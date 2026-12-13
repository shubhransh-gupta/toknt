import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { StatsStore } from '@toknt/cache';
import { getCache } from '../utils.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

async function readProxySessions(baseDir: string, limit = 50): Promise<unknown[]> {
  try {
    const raw = await readFile(join(baseDir, 'proxy-sessions.jsonl'), 'utf-8');
    return raw
      .trim()
      .split('\n')
      .filter(Boolean)
      .slice(-limit)
      .map((line) => JSON.parse(line))
      .reverse();
  } catch {
    return [];
  }
}

export async function dashboardCommand(options: { port?: string } = {}): Promise<void> {
  const port = options.port ? parseInt(options.port, 10) : 4173;
  const cache = getCache();
  const baseDir = cache.getBaseDir();
  const statsStore = new StatsStore(baseDir);

  const here = dirname(fileURLToPath(import.meta.url));
  const observatoryDist = join(here, '..', '..', '..', 'observatory', 'dist');

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0];

    if (urlPath === '/api/live') {
      const [stats, recentActivity, proxySessions, config] = await Promise.all([
        statsStore.load(),
        statsStore.recentActivity(40),
        readProxySessions(baseDir, 40),
        cache.getConfig(),
      ]);
      res.writeHead(200, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      });
      res.end(
        JSON.stringify({
          live: true,
          baseDir,
          mode: config.mode,
          stats,
          recentActivity,
          proxySessions,
        })
      );
      return;
    }

    const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    let filePath = join(observatoryDist, relPath);
    try {
      const info = await stat(filePath);
      if (info.isDirectory()) filePath = join(filePath, 'index.html');
    } catch {
      filePath = join(observatoryDist, 'index.html');
    }

    try {
      const body = await readFile(filePath);
      const mime = MIME_TYPES[extname(filePath)] ?? 'application/octet-stream';
      res.writeHead(200, { 'content-type': mime });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Observatory build not found. Run `npm run build` first.');
    }
  });

  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  console.log(`\nTokn't Live Observatory running at http://127.0.0.1:${addr.port}`);
  console.log(`Reading real-time telemetry from ${baseDir}`);
  console.log('Press Ctrl+C to stop.\n');

  await new Promise<void>((resolve) => {
    const stop = () => server.close(() => resolve());
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  });
}
