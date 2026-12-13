import http from 'node:http';
import https from 'node:https';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { LocalCache, StatsStore } from '@toknt/cache';
import { TokntEngine, type OptimizationMode } from '@toknt/core';
import { optimizeAnthropicPayload, optimizeOpenAIPayload } from './optimizer-bridge.js';

export interface TokntProxyOptions {
  port?: number;
  host?: string;
  mode?: OptimizationMode;
  baseDir?: string;
  anthropicTarget?: string;
  openaiTarget?: string;
  onRequestLogged?: (event: ProxyTelemetryEvent) => void;
}

export interface ProxyTelemetryEvent {
  at: string;
  provider: 'anthropic' | 'openai';
  path: string;
  model?: string;
  originalTokens: number;
  optimizedTokens: number;
  savedTokens: number;
  compressedItems: number;
  strategies: string[];
  upstreamInputTokens?: number;
  upstreamOutputTokens?: number;
  upstreamCacheReadTokens?: number;
  statusCode: number;
  latencyMs: number;
}

export interface TokntProxyInstance {
  server: http.Server;
  port: number;
  url: string;
  getSessionTotals: () => {
    requests: number;
    compressedRequests: number;
    originalTokens: number;
    optimizedTokens: number;
    savedTokens: number;
    upstreamInputTokens: number;
    upstreamOutputTokens: number;
  };
  close: () => Promise<void>;
}

function readRequestBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function extractUsageFromText(
  provider: 'anthropic' | 'openai',
  text: string
): { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number } {
  const result: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number } = {};

  if (provider === 'anthropic') {
    const inMatch = text.match(/"input_tokens"\s*:\s*(\d+)/);
    const outMatches = [...text.matchAll(/"output_tokens"\s*:\s*(\d+)/g)];
    const cacheMatch = text.match(/"cache_read_input_tokens"\s*:\s*(\d+)/);
    if (inMatch) result.inputTokens = parseInt(inMatch[1], 10);
    if (outMatches.length > 0) {
      result.outputTokens = parseInt(outMatches[outMatches.length - 1][1], 10);
    }
    if (cacheMatch) result.cacheReadTokens = parseInt(cacheMatch[1], 10);
  } else {
    const inMatch = text.match(/"(?:prompt_tokens|input_tokens)"\s*:\s*(\d+)/);
    const outMatch = text.match(/"(?:completion_tokens|output_tokens)"\s*:\s*(\d+)/);
    if (inMatch) result.inputTokens = parseInt(inMatch[1], 10);
    if (outMatch) result.outputTokens = parseInt(outMatch[1], 10);
  }

  return result;
}

export async function startTokntProxy(options: TokntProxyOptions = {}): Promise<TokntProxyInstance> {
  const cache = new LocalCache(options.baseDir);
  const config = await cache.getConfig();
  const mode: OptimizationMode = options.mode ?? config.mode ?? 'balanced';
  const engine = new TokntEngine({ cache, mode });
  const statsStore = new StatsStore(cache.getBaseDir());

  const anthropicTarget = options.anthropicTarget ?? 'https://api.anthropic.com';
  const openaiTarget = options.openaiTarget ?? 'https://api.openai.com';

  const totals = {
    requests: 0,
    compressedRequests: 0,
    originalTokens: 0,
    optimizedTokens: 0,
    savedTokens: 0,
    upstreamInputTokens: 0,
    upstreamOutputTokens: 0,
  };

  const server = http.createServer(async (req, res) => {
    const urlPath = req.url ?? '/';

    if (req.method === 'GET' && urlPath === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, mode, totals }));
      return;
    }

    if (req.method === 'GET' && urlPath === '/_toknt/stats') {
      const persisted = await statsStore.load();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ session: totals, persisted }));
      return;
    }

    const startedAt = Date.now();
    const rawBody = await readRequestBody(req);

    const isAnthropic =
      urlPath.startsWith('/v1/messages') ||
      urlPath.startsWith('/anthropic/') ||
      Boolean(req.headers['x-api-key'] || req.headers['anthropic-version']);

    const provider: 'anthropic' | 'openai' = isAnthropic ? 'anthropic' : 'openai';
    const targetBase = provider === 'anthropic' ? anthropicTarget : openaiTarget;
    const forwardPath = urlPath.startsWith('/anthropic/') ? urlPath.slice('/anthropic'.length) : urlPath;
    const targetUrl = new URL(forwardPath, targetBase);

    let forwardBody = rawBody;
    let optSummary = {
      originalTokens: 0,
      optimizedTokens: 0,
      savedTokens: 0,
      compressedItems: 0,
      strategies: [] as string[],
    };
    let modelName: string | undefined;

    const contentType = req.headers['content-type'] ?? '';
    if (req.method === 'POST' && contentType.includes('application/json') && rawBody.length > 0) {
      try {
        const parsed = JSON.parse(rawBody.toString('utf-8')) as Record<string, unknown>;
        if (typeof parsed.model === 'string') modelName = parsed.model;

        if (provider === 'anthropic' && forwardPath.startsWith('/v1/messages')) {
          const result = await optimizeAnthropicPayload(parsed, engine);
          optSummary = result;
          if (result.compressedItems > 0) {
            forwardBody = Buffer.from(JSON.stringify(result.body), 'utf-8');
          }
        } else if (
          provider === 'openai' &&
          (forwardPath.startsWith('/v1/chat/completions') || forwardPath.startsWith('/v1/responses'))
        ) {
          const result = await optimizeOpenAIPayload(parsed, engine);
          optSummary = result;
          if (result.compressedItems > 0) {
            forwardBody = Buffer.from(JSON.stringify(result.body), 'utf-8');
          }
        }
      } catch {
        // Malformed JSON or unsupported body: forward rawBody untouched
      }
    }

    const forwardHeaders: Record<string, string | string[] | undefined> = { ...req.headers };
    delete forwardHeaders.host;
    delete forwardHeaders['content-length'];
    if (forwardBody.length > 0) {
      forwardHeaders['content-length'] = String(forwardBody.length);
    }

    const transport = targetUrl.protocol === 'https:' ? https : http;
    const upstreamReq = transport.request(
      targetUrl,
      {
        method: req.method,
        headers: forwardHeaders,
      },
      (upstreamRes) => {
        const responseHeaders = { ...upstreamRes.headers };
        res.writeHead(upstreamRes.statusCode ?? 502, responseHeaders);

        const responseChunks: Buffer[] = [];
        upstreamRes.on('data', (chunk: Buffer) => {
          if (responseChunks.length < 256) {
            responseChunks.push(chunk);
          }
          res.write(chunk);
        });

        upstreamRes.on('end', async () => {
          const latencyMs = Date.now() - startedAt;
          const respText = Buffer.concat(responseChunks).toString('utf-8');
          const usage = extractUsageFromText(provider, respText);

          totals.requests += 1;
          totals.originalTokens += optSummary.originalTokens;
          totals.optimizedTokens += optSummary.optimizedTokens;
          totals.savedTokens += optSummary.savedTokens;
          if (optSummary.compressedItems > 0) totals.compressedRequests += 1;
          if (usage.inputTokens) totals.upstreamInputTokens += usage.inputTokens;
          if (usage.outputTokens) totals.upstreamOutputTokens += usage.outputTokens;

          const telemetry: ProxyTelemetryEvent = {
            at: new Date().toISOString(),
            provider,
            path: forwardPath,
            model: modelName,
            originalTokens: optSummary.originalTokens,
            optimizedTokens: optSummary.optimizedTokens,
            savedTokens: optSummary.savedTokens,
            compressedItems: optSummary.compressedItems,
            strategies: optSummary.strategies,
            upstreamInputTokens: usage.inputTokens,
            upstreamOutputTokens: usage.outputTokens,
            upstreamCacheReadTokens: usage.cacheReadTokens,
            statusCode: upstreamRes.statusCode ?? 502,
            latencyMs,
          };

          try {
            if (optSummary.compressedItems > 0) {
              await statsStore.recordOptimization(optSummary.originalTokens, optSummary.optimizedTokens);
            }
            if (optSummary.originalTokens > 0) {
              await statsStore.recordEvent({
                tool: `proxy:${provider}`,
                delivered: optSummary.compressedItems > 0,
                originalTokens: optSummary.originalTokens,
                optimizedTokens: optSummary.optimizedTokens,
                savedTokens: optSummary.savedTokens,
                strategy: optSummary.strategies[0] ?? 'proxy_passthrough',
              });
            }
            const logPath = join(cache.getBaseDir(), 'proxy-sessions.jsonl');
            await mkdir(cache.getBaseDir(), { recursive: true });
            await appendFile(logPath, `${JSON.stringify(telemetry)}\n`, 'utf-8');
          } catch {
            // Never fail proxy response on telemetry error
          }

          options.onRequestLogged?.(telemetry);
          res.end();
        });
      }
    );

    upstreamReq.on('error', (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json' });
      }
      res.end(JSON.stringify({ error: 'toknt_proxy_upstream_error', message: err.message }));
    });

    if (forwardBody.length > 0) {
      upstreamReq.write(forwardBody);
    }
    upstreamReq.end();
  });

  await new Promise<void>((resolve) => {
    server.listen(options.port ?? 8787, options.host ?? '127.0.0.1', () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const host = options.host ?? '127.0.0.1';

  return {
    server,
    port: addr.port,
    url: `http://${host}:${addr.port}`,
    getSessionTotals: () => ({ ...totals }),
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
