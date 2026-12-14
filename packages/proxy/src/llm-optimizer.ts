import { createHash } from 'node:crypto';
import { TokntEngine } from '@toknt/core';
import { compressJsonPayload, compressLogOutput } from '@toknt/optimizer';
import { estimateTokens } from '@toknt/tokenizer';

const BASE64_BLOB_RE = /data:[a-zA-Z0-9/+.-]+;base64,[A-Za-z0-9+/=]{400,}/g;

export interface SmartTextResult {
  text: string;
  changed: boolean;
  strategy?: string;
}

function hashText(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/**
 * Smart LLM-layer text compressor for non-tool_result message blocks
 * (older conversation turns, pasted logs, JSON dumps, repeated blocks, base64 blobs).
 */
export async function smartCompressMessageText(
  text: string,
  options: {
    engine: TokntEngine;
    seenHashes: Map<string, string>;
    isOlderTurn: boolean;
    role: string;
  }
): Promise<SmartTextResult> {
  if (!text || text.length < 350) {
    return { text, changed: false };
  }

  // 1. Strip huge inline base64 blobs in older turns
  let working = text;
  let changed = false;
  let strategy: string | undefined;

  if (options.isOlderTurn && BASE64_BLOB_RE.test(working)) {
    working = working.replace(BASE64_BLOB_RE, (m) => `[BASE64_BLOB_OMITTED len=${m.length}]`);
    changed = true;
    strategy = 'blob_strip';
  }

  // 2. Deduplicate identical large message blocks across conversation turns
  const h = hashText(working);
  if (working.length >= 600) {
    const prevUri = options.seenHashes.get(h);
    if (prevUri) {
      return {
        text: `[DEDUPED ${options.role.toUpperCase()} CONTEXT — identical to earlier turn · ${prevUri}]`,
        changed: true,
        strategy: 'turn_dedup',
      };
    }
  }

  // 3. Compact large JSON payloads pasted directly in messages
  const jsonRes = compressJsonPayload(working);
  if (jsonRes) {
    const entry = await options.engine.cache.store('tool', working, { role: options.role, format: 'json' });
    const uri = options.engine.cache.makeUri('tool', entry.id);
    options.seenHashes.set(h, uri);
    return {
      text: `[COMPRESSED JSON (${options.role}) · ${uri}]\n${jsonRes.compressed}`,
      changed: true,
      strategy: 'llm_json_compaction',
    };
  }

  // 4. For older turns (not the active user prompt!), compress long logs or long code/text dumps
  if (options.isOlderTurn) {
    const lines = working.split('\n');
    if (lines.length > 45) {
      const logRes = compressLogOutput(working, 28);
      if (logRes.compressed.length < working.length * 0.78) {
        const entry = await options.engine.cache.store('output', working, { role: options.role, lines: lines.length });
        const uri = options.engine.cache.makeUri('output', entry.id);
        options.seenHashes.set(h, uri);
        return {
          text: `[COMPACTED OLDER TURN (${options.role}, ${lines.length}→${logRes.keptLines}L) · ${uri}]\n${logRes.compressed}`,
          changed: true,
          strategy: 'sliding_window_compaction',
        };
      }
    }
  }

  // Record hash for future turns
  if (working.length >= 600) {
    const entry = await options.engine.cache.store('tool', working, { role: options.role });
    const uri = options.engine.cache.makeUri('tool', entry.id);
    options.seenHashes.set(h, uri);
  }

  return { text: working, changed, strategy };
}

/**
 * Find the index of the last message containing a `cache_control` breakpoint
 * so we never mutate prefix-cached messages before it.
 */
export function findLastCacheControlIndex(messages: unknown[]): number {
  let lastIdx = -1;
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (!msg || typeof msg !== 'object') continue;
    const content = (msg as Record<string, unknown>).content;
    if (Array.isArray(content)) {
      for (const block of content) {
        if (block && typeof block === 'object' && 'cache_control' in (block as Record<string, unknown>)) {
          lastIdx = i;
        }
      }
    }
  }
  return lastIdx;
}

export function estimateMessageTokens(msg: unknown): number {
  if (!msg || typeof msg !== 'object') return 0;
  return estimateTokens(JSON.stringify(msg)).tokens;
}
