import http from 'node:http';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, afterEach } from 'vitest';
import { startTokntProxy, type TokntProxyInstance } from './server.js';

describe('@toknt/proxy', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('compresses Anthropic tool_result payloads, streams SSE, and records real usage + stats', async () => {
    const tmpBase = await mkdtemp(join(tmpdir(), 'toknt-proxy-test-'));
    cleanups.push(() => rm(tmpBase, { recursive: true, force: true }));

    const receivedBodies: unknown[] = [];
    const upstream = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
        receivedBodies.push(body);

        if (req.url === '/v1/messages' && body.stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write('event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":142,"cache_read_input_tokens":20}}}\n\n');
          res.write('event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":35}}\n\n');
          res.end('data: [DONE]\n\n');
          return;
        }

        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'msg_1', usage: { input_tokens: 142, output_tokens: 35 } }));
      });
    });

    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
    cleanups.push(() => {
      upstream.closeAllConnections?.();
      return new Promise<void>((r) => upstream.close(() => r()));
    });
    const upstreamPort = (upstream.address() as AddressInfo).port;

    const proxy: TokntProxyInstance = await startTokntProxy({
      port: 0,
      mode: 'balanced',
      baseDir: tmpBase,
      anthropicTarget: `http://127.0.0.1:${upstreamPort}`,
      openaiTarget: `http://127.0.0.1:${upstreamPort}`,
    });
    cleanups.push(() => proxy.close());

    const bigJson = JSON.stringify({
      items: Array.from({ length: 40 }, (_, i) => ({
        id: i,
        name: `record-${i}`,
        description: 'A'.repeat(220),
      })),
    });

    const payload = {
      model: 'claude-sonnet-4-5',
      stream: true,
      messages: [
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'tu_1', name: 'mcp_search', input: { q: 'users' } }],
        },
        {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: bigJson }],
        },
      ],
    };

    const resp = await fetch(`${proxy.url}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': 'sk-ant-test',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(payload),
    });

    expect(resp.status).toBe(200);
    const sseText = await resp.text();
    expect(sseText).toContain('message_start');

    expect(receivedBodies.length).toBe(1);
    const forwarded = receivedBodies[0] as { messages: Array<{ content: Array<{ content: string }> }> };
    const forwardedText = forwarded.messages[1].content[0].content;
    expect(forwardedText.length).toBeLessThan(bigJson.length * 0.4);
    expect(forwardedText).toContain('toknt://tool/');

    // Allow async telemetry flush
    await new Promise((r) => setTimeout(r, 30));

    const totals = proxy.getSessionTotals();
    expect(totals.requests).toBe(1);
    expect(totals.compressedRequests).toBe(1);
    expect(totals.savedTokens).toBeGreaterThan(500);
    expect(totals.upstreamInputTokens).toBe(142);
    expect(totals.upstreamOutputTokens).toBe(35);

    const statsRaw = await readFile(join(tmpBase, 'stats.json'), 'utf-8');
    const stats = JSON.parse(statsRaw);
    expect(stats.savedTokens).toBeGreaterThan(500);
    expect(stats.compressedOutputs).toBe(1);
  });

  it('compresses OpenAI tool messages and deduplicates repeated file reads across turns', async () => {
    const tmpBase = await mkdtemp(join(tmpdir(), 'toknt-proxy-oai-'));
    cleanups.push(() => rm(tmpBase, { recursive: true, force: true }));

    const receivedBodies: unknown[] = [];
    const upstream = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        receivedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'chatcmpl-1', usage: { prompt_tokens: 95, completion_tokens: 18 } }));
      });
    });

    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
    cleanups.push(() => {
      upstream.closeAllConnections?.();
      return new Promise<void>((r) => upstream.close(() => r()));
    });
    const upstreamPort = (upstream.address() as AddressInfo).port;

    const proxy = await startTokntProxy({
      port: 0,
      mode: 'safe',
      baseDir: tmpBase,
      openaiTarget: `http://127.0.0.1:${upstreamPort}`,
    });
    cleanups.push(() => proxy.close());

    const fileText = Array.from({ length: 120 }, (_, i) => `export const val${i} = ${i};`).join('\n');

    const payload = {
      model: 'gpt-4o',
      messages: [
        {
          role: 'assistant',
          tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"src/a.ts"}' } }],
        },
        { role: 'tool', tool_call_id: 'c1', content: fileText },
        {
          role: 'assistant',
          tool_calls: [{ id: 'c2', type: 'function', function: { name: 'read_file', arguments: '{"path":"src/a.ts"}' } }],
        },
        { role: 'tool', tool_call_id: 'c2', content: fileText },
      ],
    };

    const resp = await fetch(`${proxy.url}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer sk-test' },
      body: JSON.stringify(payload),
    });

    expect(resp.status).toBe(200);
    const forwarded = receivedBodies[0] as { messages: Array<{ role: string; content: string }> };
    // Second identical read of src/a.ts must be deduplicated even in safe mode
    expect(forwarded.messages[3].content).toContain('[UNCHANGED FILE]');
    expect(forwarded.messages[3].content).toContain('toknt://file/');
  });

  it('compacts older LLM conversation turns while preserving cache_control prefix and latest turns', async () => {
    const tmpBase = await mkdtemp(join(tmpdir(), 'toknt-proxy-llm-'));
    cleanups.push(() => rm(tmpBase, { recursive: true, force: true }));

    const receivedBodies: unknown[] = [];
    const upstream = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        receivedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf-8')));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id: 'msg_2', usage: { input_tokens: 210, output_tokens: 20 } }));
      });
    });

    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
    cleanups.push(() => {
      upstream.closeAllConnections?.();
      return new Promise<void>((r) => upstream.close(() => r()));
    });
    const upstreamPort = (upstream.address() as AddressInfo).port;

    const proxy = await startTokntProxy({
      port: 0,
      mode: 'balanced',
      baseDir: tmpBase,
      anthropicTarget: `http://127.0.0.1:${upstreamPort}`,
    });
    cleanups.push(() => proxy.close());

    const longOldLog = Array.from({ length: 70 }, (_, i) => `2026-12-14T10:00:00Z INFO Step ${i} completed`).join('\n');
    const cachedBlockText = 'CACHED_PREFIX '.repeat(80);

    const payload = {
      model: 'claude-sonnet-4-5',
      messages: [
        { role: 'user', content: [{ type: 'text', text: cachedBlockText, cache_control: { type: 'ephemeral' } }] },
        { role: 'assistant', content: longOldLog },
        { role: 'user', content: 'Now check the latest status' },
        { role: 'assistant', content: 'Checking latest status.' },
        { role: 'user', content: 'Please fix the bug in auth.ts' },
      ],
    };

    const resp = await fetch(`${proxy.url}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': 'sk-ant-test' },
      body: JSON.stringify(payload),
    });

    expect(resp.status).toBe(200);
    const forwarded = receivedBodies[0] as { messages: Array<{ role: string; content: unknown }> };
    // Prefix with cache_control must remain 100% intact
    expect((forwarded.messages[0].content as Array<{ text: string }>)[0].text).toBe(cachedBlockText);
    // Older turn after cache_control must be compacted
    expect(String(forwarded.messages[1].content)).toContain('[COMPACTED OLDER TURN');
    // Latest turn must remain verbatim
    expect(forwarded.messages[4].content).toBe('Please fix the bug in auth.ts');
  });
});
