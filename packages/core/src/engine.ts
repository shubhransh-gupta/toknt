import { createHash } from 'node:crypto';
import { SessionReplayStore, type LocalCache } from '@toknt/cache';
import { estimateTokens } from '@toknt/tokenizer';
import {
  detectTestRunner,
  summarizeByRunner,
  parseDirectoryPaths,
  compressJsonPayload,
  compressLogOutput,
  compressCodeSkeleton,
} from '@toknt/optimizer';
import type { OptimizationMode } from './classifier.js';
import type { ContextItem, ContextItemType } from './classifier.js';
import { classifyContextItem } from './classifier.js';
import { validateOptimization, redactSecrets } from './safety.js';
import { MetricsEngine } from './metrics.js';

export interface OptimizationResult {
  content: string;
  optimized: boolean;
  strategy?: string;
  recallUri?: string;
  safetyConfidence: number;
  passthroughReason?: string;
}

export interface TokntEngineOptions {
  cache: LocalCache;
  mode?: OptimizationMode;
  sessionId?: string;
}

export class TokntEngine {
  readonly cache: LocalCache;
  readonly mode: OptimizationMode;
  readonly metrics: MetricsEngine;
  readonly sessionId: string;
  private replayStore: SessionReplayStore;

  private fileHashes = new Map<string, string>();
  private toolOutputHashes = new Map<string, string>();

  constructor(options: TokntEngineOptions) {
    this.cache = options.cache;
    this.mode = options.mode ?? 'safe';
    this.sessionId = options.sessionId ?? `session-${new Date().toISOString().slice(0, 10)}`;
    this.metrics = new MetricsEngine(this.sessionId);
    this.replayStore = new SessionReplayStore(this.cache.getBaseDir());
  }

  async processContextItem(item: ContextItem): Promise<OptimizationResult> {
    this.metrics.recordToolCall();

    const enriched = await this.enrichWithDuplicateInfo(item);
    const validation = validateOptimization(enriched, this.mode);
    const origTokens = estimateTokens(item.content).tokens;

    if (validation.action === 'passthrough') {
      const safeContent = redactSecrets(item.content);
      this.metrics.recordPassthrough(safeContent);
      const optTokens = estimateTokens(safeContent).tokens;
      await this.replayStore
        .append({
          at: new Date().toISOString(),
          sessionId: this.sessionId,
          itemId: item.id,
          type: item.type,
          toolName: item.toolName,
          path: item.path,
          optimized: false,
          reason: validation.reason,
          originalTokens: origTokens,
          optimizedTokens: optTokens,
          savedTokens: Math.max(0, origTokens - optTokens),
        })
        .catch(() => {});
      return {
        content: safeContent,
        optimized: false,
        safetyConfidence: validation.confidence,
        passthroughReason: validation.reason,
      };
    }

    const result = await this.compress(enriched);
    this.metrics.recordOptimization(
      item.content,
      result.content,
      result.strategy ?? 'unknown',
      result.safetyConfidence
    );
    const optTokens = estimateTokens(result.content).tokens;
    await this.replayStore
      .append({
        at: new Date().toISOString(),
        sessionId: this.sessionId,
        itemId: item.id,
        type: item.type,
        toolName: item.toolName,
        path: item.path,
        optimized: result.optimized,
        strategy: result.strategy,
        reason: result.passthroughReason,
        originalTokens: origTokens,
        optimizedTokens: optTokens,
        savedTokens: Math.max(0, origTokens - optTokens),
        recallUri: result.recallUri,
      })
      .catch(() => {});
    return result;
  }

  private async enrichWithDuplicateInfo(item: ContextItem): Promise<ContextItem> {
    if (item.type === 'file_read' && item.path) {
      const hash = this.hashContent(item.content);
      const key = `file:${item.path}`;
      const prevHash = this.fileHashes.get(item.path) ?? (await this.cache.getSeenHash(key));
      if (prevHash && prevHash === hash) {
        return { ...item, metadata: { ...item.metadata, isDuplicate: true, hash } };
      }
      this.fileHashes.set(item.path, hash);
      await this.cache.setSeenHash(key, hash);
      return { ...item, metadata: { ...item.metadata, hash } };
    }

    if (item.type === 'tool_output') {
      const hash = this.hashContent(item.content);
      const toolKey = item.toolName ?? 'default';
      const key = `tool:${toolKey}`;
      const prevHash = this.toolOutputHashes.get(toolKey) ?? (await this.cache.getSeenHash(key));
      if (prevHash && prevHash === hash) {
        return { ...item, metadata: { ...item.metadata, isDuplicate: true, hash } };
      }
      this.toolOutputHashes.set(toolKey, hash);
      await this.cache.setSeenHash(key, hash);
      return { ...item, metadata: { ...item.metadata, hash } };
    }

    return item;
  }

  private async compress(item: ContextItem): Promise<OptimizationResult> {
    if (item.type === 'file_read' && item.metadata?.isDuplicate) {
      return this.compressDuplicateFile(item);
    }

    if (item.type === 'tool_output' && item.metadata?.isDuplicate) {
      return this.compressDuplicateToolOutput(item);
    }

    if (item.type === 'file_read') {
      return this.compressLargeFile(item);
    }

    if (item.type === 'terminal_output') {
      return this.compressTerminalOutput(item);
    }

    if (item.type === 'directory_listing') {
      return this.compressDirectoryListing(item);
    }

    if (item.type === 'tool_output') {
      return this.compressToolOutput(item);
    }

    if (item.type === 'log' || item.type === 'documentation') {
      return this.compressLogOrDoc(item);
    }

    return {
      content: redactSecrets(item.content),
      optimized: false,
      safetyConfidence: 0,
      passthroughReason: 'No applicable optimizer',
    };
  }

  private async compressLargeFile(item: ContextItem): Promise<OptimizationResult> {
    const lines = item.content.split('\n');
    const path = item.path ?? 'unknown';
    const entry = await this.cache.store('file', item.content, { path, lines: lines.length }, path);
    const uri = this.cache.makeUri('file', entry.id);
    const skeleton = compressCodeSkeleton(item.content);
    const compressed = `[LARGE FILE — ${path}]
${lines.length} lines · full content stored locally (${skeleton.usedSkeleton ? 'AST-lite skeleton' : 'head/tail'}).
Reference: ${uri}

${skeleton.compressed}`;

    return {
      content: compressed.trim(),
      optimized: true,
      strategy: skeleton.usedSkeleton ? 'code_skeleton' : 'large_file',
      recallUri: uri,
      safetyConfidence: 0.85,
    };
  }

  private async compressDuplicateFile(item: ContextItem): Promise<OptimizationResult> {
    const hash = item.metadata?.hash as string;
    const path = item.path ?? 'unknown';
    await this.cache.store('file', item.content, { path }, path);
    const uri = this.cache.makeUri('file', hash);

    const compressed = `[UNCHANGED FILE]

${path} was already loaded.

Content hash:
${hash}

Full content is available for recall.
Reference: ${uri}`;

    return {
      content: compressed,
      optimized: true,
      strategy: 'duplicate_file',
      recallUri: uri,
      safetyConfidence: 1.0,
    };
  }

  private async compressDuplicateToolOutput(item: ContextItem): Promise<OptimizationResult> {
    const hash = item.metadata?.hash as string;
    await this.cache.store('tool', item.content, { toolName: item.toolName });
    const uri = this.cache.makeUri('tool', hash);

    const compressed = `[UNCHANGED TOOL OUTPUT]

Previously returned:
output:${hash}

No changes detected.
Reference: ${uri}`;

    return {
      content: compressed,
      optimized: true,
      strategy: 'duplicate_tool_output',
      recallUri: uri,
      safetyConfidence: 1.0,
    };
  }

  private async compressTerminalOutput(item: ContextItem): Promise<OptimizationResult> {
    const jsonResult = compressJsonPayload(item.content);
    if (jsonResult) {
      const entry = await this.cache.store('output', item.content, { format: 'json' });
      const uri = this.cache.makeUri('output', entry.id);
      return {
        content: `[COMPRESSED JSON OUTPUT]\nReference: ${uri}\n\n${jsonResult.compressed}`,
        optimized: true,
        strategy: 'json_compaction',
        recallUri: uri,
        safetyConfidence: 0.9,
      };
    }

    const runner = detectTestRunner(item.content);
    const hasTestMarkers =
      runner !== 'generic' ||
      /\b(?:\d+\s+(?:passed|failed|skipped|tests?)|test\s+suites?:|assert(?:ion)?\s+error)\b/i.test(
        item.content
      ) ||
      /(?:^|\n)\s*(?:PASS|FAIL)\s+\S+/.test(item.content);

    if (!hasTestMarkers) {
      const logResult = compressLogOutput(item.content);
      const entry = await this.cache.store('output', item.content, {
        lines: logResult.totalLines,
        format: 'terminal_log',
      });
      const uri = this.cache.makeUri('output', entry.id);
      return {
        content: `[TERMINAL OUTPUT — ${logResult.totalLines}→${logResult.keptLines} lines]\nFull output stored locally: ${uri}\n\n${logResult.compressed}`,
        optimized: true,
        strategy: 'terminal_log',
        recallUri: uri,
        safetyConfidence: 0.85,
      };
    }

    const summary = summarizeByRunner(item.content);
    const entry = await this.cache.store('output', item.content, {
      lines: summary.lineCount,
      runner,
    });
    const uri = this.cache.makeUri('output', entry.id);

    const summaryText = `${summary.totalTests.toLocaleString()} tests\n${summary.passed.toLocaleString()} passed\n${summary.failed.toLocaleString()} failed`;
    const compressed = `TEST RESULT (${runner})

${summaryText}

${summary.failures.length > 0 ? 'FAILURES\n\n' + summary.failures.map((f) => `❌ ${f}`).join('\n') : ''}

Full output stored locally.
Reference: ${uri}`;

    return {
      content: compressed.trim(),
      optimized: true,
      strategy: 'terminal_output',
      recallUri: uri,
      safetyConfidence: 0.85,
    };
  }

  private async compressDirectoryListing(item: ContextItem): Promise<OptimizationResult> {
    const structure = parseDirectoryPaths(item.content.split('\n'));
    const entry = await this.cache.store('directory', item.content, {
      totalFiles: structure.totalFiles,
    });
    const uri = this.cache.makeUri('directory', entry.id);

    const compressed = `PROJECT STRUCTURE

${structure.tree}

Total:
${structure.totalFiles.toLocaleString()} files

Detailed listing available for recall.
Reference: ${uri}`;

    return {
      content: compressed,
      optimized: true,
      strategy: 'directory_listing',
      recallUri: uri,
      safetyConfidence: 0.85,
    };
  }

  private async compressToolOutput(item: ContextItem): Promise<OptimizationResult> {
    const jsonResult = compressJsonPayload(item.content);
    if (jsonResult) {
      const entry = await this.cache.store('tool', item.content, { toolName: item.toolName, format: 'json' });
      const uri = this.cache.makeUri('tool', entry.id);
      return {
        content: `[COMPRESSED JSON — ${item.toolName ?? 'tool'}]\nFull payload: ${uri}\n\n${jsonResult.compressed}`,
        optimized: true,
        strategy: 'json_compaction',
        recallUri: uri,
        safetyConfidence: 0.9,
      };
    }

    const logResult = compressLogOutput(item.content);
    if (logResult.dedupedCount > 0 && logResult.compressed.length < item.content.length * 0.85) {
      const entry = await this.cache.store('tool', item.content, { toolName: item.toolName, format: 'log' });
      const uri = this.cache.makeUri('tool', entry.id);
      return {
        content: `[COMPRESSED TOOL OUTPUT — ${item.toolName ?? 'tool'} · ${logResult.totalLines}→${logResult.keptLines} lines]\nReference: ${uri}\n\n${logResult.compressed}`,
        optimized: true,
        strategy: 'log_dedup',
        recallUri: uri,
        safetyConfidence: 0.85,
      };
    }

    return {
      content: redactSecrets(item.content),
      optimized: false,
      safetyConfidence: 0,
      passthroughReason: 'No applicable optimizer',
    };
  }

  private async compressLogOrDoc(item: ContextItem): Promise<OptimizationResult> {
    const logResult = compressLogOutput(item.content);
    if (logResult.compressed.length >= item.content.length * 0.9) {
      return {
        content: redactSecrets(item.content),
        optimized: false,
        safetyConfidence: 0,
        passthroughReason: 'No meaningful reduction',
      };
    }
    const entry = await this.cache.store('output', item.content, { type: item.type });
    const uri = this.cache.makeUri('output', entry.id);
    return {
      content: `[COMPRESSED ${item.type.toUpperCase()} — ${logResult.totalLines}→${logResult.keptLines} lines]\nReference: ${uri}\n\n${logResult.compressed}`,
      optimized: true,
      strategy: 'log_dedup',
      recallUri: uri,
      safetyConfidence: 0.85,
    };
  }

  async recall(uri: string): Promise<string | null> {
    const entry = await this.cache.recall(uri);
    if (!entry) return null;
    this.metrics.recordRecall();
    return entry.content;
  }

  invalidateFile(path: string): void {
    this.fileHashes.delete(path);
  }

  private hashContent(content: string): string {
    return createHash('sha256').update(content).digest('hex').slice(0, 16);
  }
}

export function detectContextType(
  toolName: string,
  content: string,
  metadata?: Record<string, unknown>
): ContextItemType {
  const lower = toolName.toLowerCase();

  const hasPath = Boolean(metadata?.path ?? metadata?.file_path);

  if ((lower.includes('read') || lower === 'view_file' || lower === 'cat') && (hasPath || content.split('\n').length > 20)) {
    return 'file_read';
  }
  if (lower.includes('write') || lower.includes('edit')) return 'edited_file';
  if (
    lower.includes('shell') ||
    lower.includes('terminal') ||
    lower.includes('bash') ||
    lower.includes('exec_command') ||
    lower.includes('run_command')
  ) {
    return 'terminal_output';
  }
  if (lower.includes('glob') || lower.includes('list') || lower.includes('find_by_name')) {
    return 'directory_listing';
  }
  if (lower.includes('grep') || lower.includes('search')) return 'tool_output';
  if (lower.includes('diff')) return 'git_diff';

  if (content.includes('BEGIN PRIVATE KEY') || content.includes('api_key')) {
    return 'structured_data';
  }

  return 'tool_output';
}
