import { TokntEngine, detectContextType } from '@toknt/core';
import { estimateTokens } from '@toknt/tokenizer';
import {
  findLastCacheControlIndex,
  smartCompressMessageText,
} from './llm-optimizer.js';

export interface PayloadOptimizationSummary {
  body: unknown;
  originalTokens: number;
  optimizedTokens: number;
  savedTokens: number;
  compressedItems: number;
  strategies: string[];
}

interface ToolUseMeta {
  name: string;
  path?: string;
}

function extractPathFromInput(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const obj = input as Record<string, unknown>;
  for (const key of ['file_path', 'path', 'target_file', 'filename', 'uri']) {
    if (typeof obj[key] === 'string' && obj[key]) return obj[key] as string;
  }
  return undefined;
}

export async function optimizeAnthropicPayload(
  payload: Record<string, unknown>,
  engine: TokntEngine
): Promise<PayloadOptimizationSummary> {
  if (!Array.isArray(payload.messages)) {
    return { body: payload, originalTokens: 0, optimizedTokens: 0, savedTokens: 0, compressedItems: 0, strategies: [] };
  }

  const toolUseMap = new Map<string, ToolUseMeta>();
  for (const msg of payload.messages) {
    if (!msg || typeof msg !== 'object') continue;
    const content = (msg as Record<string, unknown>).content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block && typeof block === 'object' && (block as Record<string, unknown>).type === 'tool_use') {
        const b = block as Record<string, unknown>;
        if (typeof b.id === 'string' && typeof b.name === 'string') {
          toolUseMap.set(b.id, {
            name: b.name,
            path: extractPathFromInput(b.input),
          });
        }
      }
    }
  }

  let originalTokens = 0;
  let optimizedTokens = 0;
  let compressedItems = 0;
  const strategies = new Set<string>();
  const seenHashes = new Map<string, string>();
  const lastCacheIdx = findLastCacheControlIndex(payload.messages);
  const recentCutoff = Math.max(0, payload.messages.length - 2);

  const clonedMessages: unknown[] = [];
  for (let msgIdx = 0; msgIdx < payload.messages.length; msgIdx++) {
    const msg = payload.messages[msgIdx];
    if (!msg || typeof msg !== 'object') {
      clonedMessages.push(msg);
      continue;
    }
    const m = msg as Record<string, unknown>;
    const role = typeof m.role === 'string' ? m.role : 'user';
    const isProtectedByCache = msgIdx <= lastCacheIdx;
    const isOlderTurn = msgIdx < recentCutoff && !isProtectedByCache;

    if (typeof m.content === 'string') {
      const orig = estimateTokens(m.content).tokens;
      originalTokens += orig;
      if (!isProtectedByCache) {
        const smart = await smartCompressMessageText(m.content, {
          engine,
          seenHashes,
          isOlderTurn,
          role,
        });
        optimizedTokens += estimateTokens(smart.text).tokens;
        if (smart.changed) {
          compressedItems += 1;
          if (smart.strategy) strategies.add(smart.strategy);
          clonedMessages.push({ ...m, content: smart.text });
          continue;
        }
      } else {
        optimizedTokens += orig;
      }
      clonedMessages.push(msg);
      continue;
    }

    if (!Array.isArray(m.content)) {
      clonedMessages.push(msg);
      continue;
    }

    const newContent: unknown[] = [];
    for (const block of m.content) {
      if (!block || typeof block !== 'object') {
        newContent.push(block);
        continue;
      }
      const b = block as Record<string, unknown>;
      if (b.type === 'text' && typeof b.text === 'string' && !('cache_control' in b)) {
        const orig = estimateTokens(b.text).tokens;
        originalTokens += orig;
        if (!isProtectedByCache) {
          const smart = await smartCompressMessageText(b.text, {
            engine,
            seenHashes,
            isOlderTurn,
            role,
          });
          optimizedTokens += estimateTokens(smart.text).tokens;
          if (smart.changed) {
            compressedItems += 1;
            if (smart.strategy) strategies.add(smart.strategy);
            newContent.push({ ...b, text: smart.text });
            continue;
          }
        } else {
          optimizedTokens += orig;
        }
        newContent.push(block);
        continue;
      }

      if (b.type !== 'tool_result') {
        newContent.push(block);
        continue;
      }

      const toolUseId = typeof b.tool_use_id === 'string' ? b.tool_use_id : '';
      const meta = toolUseMap.get(toolUseId) ?? { name: 'tool_result' };

      if (typeof b.content === 'string') {
        const orig = estimateTokens(b.content).tokens;
        originalTokens += orig;
        const ctxType = detectContextType(meta.name, b.content, meta.path ? { path: meta.path } : undefined);
        const res = await engine.processContextItem({
          id: `proxy-${toolUseId || Date.now()}`,
          type: ctxType,
          content: b.content,
          path: meta.path,
          toolName: meta.name,
        });
        const opt = estimateTokens(res.content).tokens;
        optimizedTokens += opt;
        if (res.optimized) {
          compressedItems += 1;
          if (res.strategy) strategies.add(res.strategy);
          newContent.push({ ...b, content: res.content });
        } else {
          newContent.push(block);
        }
        continue;
      }

      if (Array.isArray(b.content)) {
        const newInner: unknown[] = [];
        for (const sub of b.content) {
          if (!sub || typeof sub !== 'object') {
            newInner.push(sub);
            continue;
          }
          const s = sub as Record<string, unknown>;
          if (s.type !== 'text' || typeof s.text !== 'string') {
            newInner.push(sub);
            continue;
          }

          const orig = estimateTokens(s.text).tokens;
          originalTokens += orig;
          const ctxType = detectContextType(meta.name, s.text, meta.path ? { path: meta.path } : undefined);
          const res = await engine.processContextItem({
            id: `proxy-${toolUseId || Date.now()}`,
            type: ctxType,
            content: s.text,
            path: meta.path,
            toolName: meta.name,
          });
          const opt = estimateTokens(res.content).tokens;
          optimizedTokens += opt;
          if (res.optimized) {
            compressedItems += 1;
            if (res.strategy) strategies.add(res.strategy);
            newInner.push({ ...s, text: res.content });
          } else {
            newInner.push(sub);
          }
        }
        newContent.push({ ...b, content: newInner });
        continue;
      }

      newContent.push(block);
    }

    clonedMessages.push({ ...m, content: newContent });
  }

  return {
    body: { ...payload, messages: clonedMessages },
    originalTokens,
    optimizedTokens,
    savedTokens: Math.max(0, originalTokens - optimizedTokens),
    compressedItems,
    strategies: [...strategies],
  };
}

export async function optimizeOpenAIPayload(
  payload: Record<string, unknown>,
  engine: TokntEngine
): Promise<PayloadOptimizationSummary> {
  let originalTokens = 0;
  let optimizedTokens = 0;
  let compressedItems = 0;
  const strategies = new Set<string>();

  if (Array.isArray(payload.messages)) {
    const toolCallMap = new Map<string, ToolUseMeta>();
    for (const msg of payload.messages) {
      if (!msg || typeof msg !== 'object') continue;
      const m = msg as Record<string, unknown>;
      if (Array.isArray(m.tool_calls)) {
        for (const tc of m.tool_calls) {
          if (!tc || typeof tc !== 'object') continue;
          const call = tc as Record<string, unknown>;
          const fn = call.function as Record<string, unknown> | undefined;
          if (typeof call.id === 'string' && fn && typeof fn.name === 'string') {
            let parsedArgs: unknown;
            if (typeof fn.arguments === 'string') {
              try {
                parsedArgs = JSON.parse(fn.arguments);
              } catch {
                // ignore
              }
            }
            toolCallMap.set(call.id, {
              name: fn.name,
              path: extractPathFromInput(parsedArgs),
            });
          }
        }
      }
    }

    const seenHashes = new Map<string, string>();
    const recentCutoff = Math.max(0, payload.messages.length - 2);
    const clonedMessages: unknown[] = [];
    for (let msgIdx = 0; msgIdx < payload.messages.length; msgIdx++) {
      const msg = payload.messages[msgIdx];
      if (!msg || typeof msg !== 'object') {
        clonedMessages.push(msg);
        continue;
      }
      const m = msg as Record<string, unknown>;
      const role = typeof m.role === 'string' ? m.role : 'user';
      const isOlderTurn = msgIdx < recentCutoff;

      if (m.role !== 'tool') {
        if (typeof m.content === 'string') {
          const orig = estimateTokens(m.content).tokens;
          originalTokens += orig;
          const smart = await smartCompressMessageText(m.content, {
            engine,
            seenHashes,
            isOlderTurn,
            role,
          });
          optimizedTokens += estimateTokens(smart.text).tokens;
          if (smart.changed) {
            compressedItems += 1;
            if (smart.strategy) strategies.add(smart.strategy);
            clonedMessages.push({ ...m, content: smart.text });
            continue;
          }
        }
        clonedMessages.push(msg);
        continue;
      }

      if (typeof m.content !== 'string') {
        clonedMessages.push(msg);
        continue;
      }

      const callId = typeof m.tool_call_id === 'string' ? m.tool_call_id : '';
      const meta = toolCallMap.get(callId) ?? { name: typeof m.name === 'string' ? m.name : 'tool' };

      const orig = estimateTokens(m.content).tokens;
      originalTokens += orig;
      const ctxType = detectContextType(meta.name, m.content, meta.path ? { path: meta.path } : undefined);
      const res = await engine.processContextItem({
        id: `proxy-${callId || Date.now()}`,
        type: ctxType,
        content: m.content,
        path: meta.path,
        toolName: meta.name,
      });
      const opt = estimateTokens(res.content).tokens;
      optimizedTokens += opt;
      if (res.optimized) {
        compressedItems += 1;
        if (res.strategy) strategies.add(res.strategy);
        clonedMessages.push({ ...m, content: res.content });
      } else {
        clonedMessages.push(msg);
      }
    }

    return {
      body: { ...payload, messages: clonedMessages },
      originalTokens,
      optimizedTokens,
      savedTokens: Math.max(0, originalTokens - optimizedTokens),
      compressedItems,
      strategies: [...strategies],
    };
  }

  if (Array.isArray(payload.input)) {
    const fnCallMap = new Map<string, ToolUseMeta>();
    for (const item of payload.input) {
      if (!item || typeof item !== 'object') continue;
      const it = item as Record<string, unknown>;
      if (it.type === 'function_call' && typeof it.call_id === 'string' && typeof it.name === 'string') {
        let parsedArgs: unknown;
        if (typeof it.arguments === 'string') {
          try {
            parsedArgs = JSON.parse(it.arguments);
          } catch {
            // ignore
          }
        }
        fnCallMap.set(it.call_id, {
          name: it.name,
          path: extractPathFromInput(parsedArgs),
        });
      }
    }

    const clonedInput: unknown[] = [];
    for (const item of payload.input) {
      if (!item || typeof item !== 'object') {
        clonedInput.push(item);
        continue;
      }
      const it = item as Record<string, unknown>;
      if (it.type !== 'function_call_output' || typeof it.output !== 'string') {
        clonedInput.push(item);
        continue;
      }

      const callId = typeof it.call_id === 'string' ? it.call_id : '';
      const meta = fnCallMap.get(callId) ?? { name: 'function_call_output' };

      const orig = estimateTokens(it.output).tokens;
      originalTokens += orig;
      const ctxType = detectContextType(meta.name, it.output, meta.path ? { path: meta.path } : undefined);
      const res = await engine.processContextItem({
        id: `proxy-${callId || Date.now()}`,
        type: ctxType,
        content: it.output,
        path: meta.path,
        toolName: meta.name,
      });
      const opt = estimateTokens(res.content).tokens;
      optimizedTokens += opt;
      if (res.optimized) {
        compressedItems += 1;
        if (res.strategy) strategies.add(res.strategy);
        clonedInput.push({ ...it, output: res.content });
      } else {
        clonedInput.push(item);
      }
    }

    return {
      body: { ...payload, input: clonedInput },
      originalTokens,
      optimizedTokens,
      savedTokens: Math.max(0, originalTokens - optimizedTokens),
      compressedItems,
      strategies: [...strategies],
    };
  }

  return { body: payload, originalTokens: 0, optimizedTokens: 0, savedTokens: 0, compressedItems: 0, strategies: [] };
}
