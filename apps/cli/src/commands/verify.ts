import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { LocalCache } from '@toknt/cache';
import { TokntEngine } from '@toknt/core';
import { startTokntProxy } from '@toknt/proxy';

export async function verifyCommand(): Promise<void> {
  const tmpBase = await mkdtemp(join(tmpdir(), 'toknt-verify-'));
  let upstream: http.Server | undefined;
  let proxy: Awaited<ReturnType<typeof startTokntProxy>> | undefined;

  try {
    let upstreamBytes = 0;
    upstream = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks);
        upstreamBytes = raw.length;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'verify_1', usage: { input_tokens: 120, output_tokens: 15 } }));
      });
    });

    await new Promise<void>((r) => upstream!.listen(0, '127.0.0.1', r));
    const upPort = (upstream.address() as AddressInfo).port;

    proxy = await startTokntProxy({
      port: 0,
      mode: 'balanced',
      baseDir: tmpBase,
      anthropicTarget: `http://127.0.0.1:${upPort}`,
    });

    const bigJson = JSON.stringify({
      items: Array.from({ length: 40 }, (_, i) => ({
        id: i,
        data: 'X'.repeat(220),
      })),
    });

    const payload = {
      model: 'claude-sonnet-4-5',
      messages: [
        { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_1', name: 'Bash', input: {} }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: bigJson }] },
      ],
    };

    const rawBytes = Buffer.byteLength(JSON.stringify(payload), 'utf-8');
    const resp = await fetch(`${proxy.url}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': 'verify-key',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(payload),
    });

    if (!resp.ok) {
      throw new Error(`Proxy returned HTTP ${resp.status}`);
    }

    const totals = proxy.getSessionTotals();
    if (totals.savedTokens <= 0 || upstreamBytes >= rawBytes) {
      throw new Error(`Expected compression savings, got ${rawBytes} -> ${upstreamBytes} bytes`);
    }
    const cache = new LocalCache(tmpBase);
    const engine = new TokntEngine({ cache, mode: 'balanced' });
    const cacheEntries = await cache.getStats();

    const pct =
      totals.originalTokens > 0
        ? Math.round((totals.savedTokens / totals.originalTokens) * 1000) / 10
        : 0;

    console.log("\nTokn't End-to-End Verification: PASS\n");
    console.log(`  Proxy payload bytes:  ${rawBytes.toLocaleString()} B → ${upstreamBytes.toLocaleString()} B`);
    console.log(`  Tool tokens saved:    ${totals.savedTokens.toLocaleString()} (${pct}% reduction)`);
    console.log(`  Local cache entries:  ${cacheEntries.entries}`);
    console.log(`  Engine mode:          ${engine.mode}`);
    console.log('\nYour local Tokn\'t proxy + compression engine is working.\n');
  } finally {
    await proxy?.close();
    upstream?.closeAllConnections?.();
    if (upstream) {
      await new Promise<void>((r) => upstream!.close(() => r()));
    }
    await rm(tmpBase, { recursive: true, force: true });
  }
}
