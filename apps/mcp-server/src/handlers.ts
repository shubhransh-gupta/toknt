import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { LocalCache } from '@toknt/cache';
import { StatsStore } from '@toknt/cache';
import { TokntEngine, type ContextItemType } from '@toknt/core';
import {
  buildCodebaseGraph,
  saveCodebaseGraph,
  loadCodebaseGraph,
  queryCodebaseGraph,
  getGraphOverview,
  auditCodebaseBloat,
  formatBloatAuditReport,
} from '@toknt/optimizer';
import { estimateTokens } from '@toknt/tokenizer';

const COMPRESS_TYPES = new Set<ContextItemType>([
  'terminal_output',
  'file_read',
  'directory_listing',
  'tool_output',
]);

export interface McpDeps {
  cache: LocalCache;
  statsStore: StatsStore;
}

export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

export async function handleToolCall(
  name: string,
  args: Record<string, unknown> | undefined,
  deps: McpDeps
): Promise<ToolResult> {
  switch (name) {
    case 'toknt_recall':
      return handleRecall(String(args?.uri ?? ''), deps);
    case 'toknt_stats':
      return handleStats(deps);
    case 'toknt_config':
      return handleConfig(deps);
    case 'toknt_compress':
      return handleCompress(args ?? {}, deps);
    case 'toknt_index':
      return handleIndex(args ?? {}, deps);
    case 'toknt_map':
      return handleMap(args ?? {}, deps);
    case 'toknt_read':
      return handleRead(args ?? {}, deps);
    case 'toknt_audit':
      return handleAudit(args ?? {}, deps);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function engineForCurrentMode(cache: LocalCache): Promise<TokntEngine> {
  const { mode } = await cache.getConfig();
  return new TokntEngine({ cache, mode });
}

async function handleRecall(uri: string, deps: McpDeps): Promise<ToolResult> {
  const engine = await engineForCurrentMode(deps.cache);
  const content = await engine.recall(uri);
  if (!content) {
    return {
      content: [{ type: 'text', text: JSON.stringify({ uri, content: null, error: 'not_found' }) }],
      isError: true,
    };
  }
  await deps.statsStore.recordRecall();
  return { content: [{ type: 'text', text: content }] };
}

async function handleStats(deps: McpDeps): Promise<ToolResult> {
  const stats = await deps.statsStore.load();
  return { content: [{ type: 'text', text: JSON.stringify(stats, null, 2) }] };
}

async function handleConfig(deps: McpDeps): Promise<ToolResult> {
  const config = await deps.cache.getConfig();
  const cacheStats = await deps.cache.getStats();
  return {
    content: [{
      type: 'text',
      text: JSON.stringify({ config, cache: cacheStats, path: deps.cache.getBaseDir() }, null, 2),
    }],
  };
}

async function handleCompress(
  args: Record<string, unknown>,
  deps: McpDeps
): Promise<ToolResult> {
  const type = String(args.type ?? '') as ContextItemType;
  const content = String(args.content ?? '');

  if (!COMPRESS_TYPES.has(type)) {
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          error: 'invalid_type',
          message: 'type must be terminal_output, file_read, directory_listing, or tool_output',
        }),
      }],
      isError: true,
    };
  }

  if (!content) {
    return {
      content: [{ type: 'text', text: JSON.stringify({ error: 'missing_content' }) }],
      isError: true,
    };
  }

  const engine = await engineForCurrentMode(deps.cache);
  const result = await engine.processContextItem({
    id: `mcp-${Date.now()}`,
    type,
    content,
    path: args.path ? String(args.path) : undefined,
    toolName: args.toolName ? String(args.toolName) : undefined,
  });

  const origTokens = estimateTokens(content).tokens;
  const optTokens = estimateTokens(result.content).tokens;
  if (result.optimized) {
    await deps.statsStore.recordOptimization(origTokens, optTokens);
  }
  await deps.statsStore.recordEvent({
    tool: `mcp:toknt_compress:${type}`,
    delivered: result.optimized,
    originalTokens: origTokens,
    optimizedTokens: optTokens,
    savedTokens: Math.max(0, origTokens - optTokens),
    strategy: result.strategy,
  });

  return {
    content: [{
      type: 'text',
      text: JSON.stringify({
        optimized: result.optimized,
        strategy: result.strategy,
        recallUri: result.recallUri,
        safetyConfidence: result.safetyConfidence,
        passthroughReason: result.passthroughReason,
        content: result.content,
      }, null, 2),
    }],
  };
}

async function handleIndex(args: Record<string, unknown>, deps: McpDeps): Promise<ToolResult> {
  const rootDir = resolve(String(args.rootDir ?? process.cwd()));
  const graph = await buildCodebaseGraph(rootDir);
  const savedPath = await saveCodebaseGraph(deps.cache.getBaseDir(), graph);
  return {
    content: [{
      type: 'text',
      text: `${getGraphOverview(graph)}\n\nIndexed at: ${savedPath}`,
    }],
  };
}

async function handleMap(args: Record<string, unknown>, deps: McpDeps): Promise<ToolResult> {
  const rootDir = resolve(String(args.rootDir ?? process.cwd()));
  const query = args.query ? String(args.query) : '';
  const limit = typeof args.limit === 'number' ? args.limit : 12;

  let graph = await loadCodebaseGraph(deps.cache.getBaseDir(), rootDir);
  if (!graph) {
    graph = await buildCodebaseGraph(rootDir);
    await saveCodebaseGraph(deps.cache.getBaseDir(), graph);
  }

  const text = query ? queryCodebaseGraph(graph, query, limit) : getGraphOverview(graph);
  return { content: [{ type: 'text', text }] };
}

async function handleRead(args: Record<string, unknown>, deps: McpDeps): Promise<ToolResult> {
  const filePath = String(args.path ?? '');
  if (!filePath) {
    return {
      content: [{ type: 'text', text: JSON.stringify({ error: 'missing_path' }) }],
      isError: true,
    };
  }

  const absPath = resolve(filePath);
  const raw = await readFile(absPath, 'utf-8');
  const startLine = typeof args.startLine === 'number' ? args.startLine : undefined;
  const endLine = typeof args.endLine === 'number' ? args.endLine : undefined;

  if (startLine !== undefined || endLine !== undefined) {
    const lines = raw.split('\n');
    const start = Math.max(1, startLine ?? 1);
    const end = Math.min(lines.length, endLine ?? lines.length);
    const slice = lines
      .slice(start - 1, end)
      .map((l, idx) => `L${start + idx}: ${l}`)
      .join('\n');
    return { content: [{ type: 'text', text: slice }] };
  }

  const engine = await engineForCurrentMode(deps.cache);
  const result = await engine.processContextItem({
    id: `mcp-read-${Date.now()}`,
    type: 'file_read',
    content: raw,
    path: absPath,
    toolName: 'toknt_read',
  });

  const origTokens = estimateTokens(raw).tokens;
  const optTokens = estimateTokens(result.content).tokens;
  if (result.optimized) {
    await deps.statsStore.recordOptimization(origTokens, optTokens);
  }
  await deps.statsStore.recordEvent({
    tool: 'mcp:toknt_read',
    delivered: result.optimized,
    originalTokens: origTokens,
    optimizedTokens: optTokens,
    savedTokens: Math.max(0, origTokens - optTokens),
    strategy: result.strategy,
  });

  return { content: [{ type: 'text', text: result.content }] };
}

async function handleAudit(args: Record<string, unknown>, deps: McpDeps): Promise<ToolResult> {
  const rootDir = resolve(String(args.rootDir ?? process.cwd()));
  const graph = await loadCodebaseGraph(deps.cache.getBaseDir(), rootDir);
  const report = await auditCodebaseBloat(rootDir, graph ?? undefined);
  return { content: [{ type: 'text', text: formatBloatAuditReport(report) }] };
}

export const MCP_TOOLS = [
  {
    name: 'toknt_recall',
    description: 'Recall full compressed content by toknt:// URI',
    inputSchema: {
      type: 'object',
      properties: {
        uri: {
          type: 'string',
          description: 'toknt://file|output|directory|tool/<id>',
        },
      },
      required: ['uri'],
    },
  },
  {
    name: 'toknt_map',
    description: 'Query the local codebase knowledge graph for symbols, files, imports, and dependents without reading raw files',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Symbol, file, or keyword to search (omit for overview)' },
        rootDir: { type: 'string', description: 'Repository root directory (defaults to cwd)' },
        limit: { type: 'number', description: 'Max results (default 12)' },
      },
    },
  },
  {
    name: 'toknt_index',
    description: 'Build or refresh the local AST-lite codebase knowledge graph for a repository',
    inputSchema: {
      type: 'object',
      properties: {
        rootDir: { type: 'string', description: 'Repository root directory (defaults to cwd)' },
      },
    },
  },
  {
    name: 'toknt_read',
    description: 'Read a file with automatic deduplication, AST-lite skeleton compression, or exact line range slicing',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path to read' },
        startLine: { type: 'number', description: 'Optional 1-based start line' },
        endLine: { type: 'number', description: 'Optional 1-based end line' },
      },
      required: ['path'],
    },
  },
  {
    name: 'toknt_stats',
    description: 'Get real-time token savings statistics from ~/.toknt/stats.json',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'toknt_config',
    description: 'Read Toknt configuration and cache stats',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'toknt_compress',
    description: 'Compress terminal output, file reads, directory listings, or tool output',
    inputSchema: {
      type: 'object',
      properties: {
        type: {
          type: 'string',
          enum: ['terminal_output', 'file_read', 'directory_listing', 'tool_output'],
          description: 'Context item type to optimize',
        },
        content: { type: 'string', description: 'Raw content to compress' },
        path: { type: 'string', description: 'File or directory path (optional)' },
        toolName: { type: 'string', description: 'Tool name for tool_output (optional)' },
      },
      required: ['type', 'content'],
    },
  },
  {
    name: 'toknt_audit',
    description: 'Audit a codebase for orphan files, tiny wrappers, and oversized files (Ponytail bloat audit)',
    inputSchema: {
      type: 'object',
      properties: {
        rootDir: { type: 'string', description: 'Repository root directory (defaults to cwd)' },
      },
    },
  },
] as const;
