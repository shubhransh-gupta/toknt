export type SafetyLevel =
  | 'CRITICAL'
  | 'IMPORTANT'
  | 'NORMAL'
  | 'STALE'
  | 'DUPLICATE'
  | 'RECOVERABLE';

export type OptimizationMode = 'safe' | 'balanced' | 'aggressive';

export type ContextItemType =
  | 'user_request'
  | 'task_instruction'
  | 'git_diff'
  | 'compiler_error'
  | 'test_failure'
  | 'patch_anchor'
  | 'edited_file'
  | 'tool_argument'
  | 'structured_data'
  | 'file_read'
  | 'file_write'
  | 'terminal_output'
  | 'directory_listing'
  | 'tool_output'
  | 'documentation'
  | 'log'
  | 'unknown';

export interface ContextItem {
  id: string;
  type: ContextItemType;
  content: string;
  metadata?: Record<string, unknown>;
  path?: string;
  toolName?: string;
}

export interface ClassificationResult {
  level: SafetyLevel;
  compressible: boolean;
  reason: string;
}

const NEVER_COMPRESS_TYPES: Set<ContextItemType> = new Set([
  'user_request',
  'task_instruction',
  'git_diff',
  'compiler_error',
  'test_failure',
  'patch_anchor',
  'edited_file',
  'tool_argument',
  'structured_data',
]);

export function classifyContextItem(
  item: ContextItem,
  mode: OptimizationMode = 'safe'
): ClassificationResult {
  if (NEVER_COMPRESS_TYPES.has(item.type)) {
    return {
      level: 'CRITICAL',
      compressible: false,
      reason: 'Critical context — never compress',
    };
  }

  if (item.type === 'file_read' && item.metadata?.isDuplicate) {
    return {
      level: 'DUPLICATE',
      compressible: true,
      reason: 'Duplicate file read detected',
    };
  }

  if (item.type === 'tool_output' && item.metadata?.isDuplicate) {
    return {
      level: 'DUPLICATE',
      compressible: true,
      reason: 'Duplicate tool output detected',
    };
  }

  if (item.type === 'file_read' && !item.metadata?.isDuplicate) {
    const lines = item.content.split('\n').length;
    if (lines > 80 && (mode === 'balanced' || mode === 'aggressive')) {
      return {
        level: 'RECOVERABLE',
        compressible: true,
        reason: `Large file read (${lines} lines)`,
      };
    }
    if (lines > 40 && mode === 'aggressive') {
      return {
        level: 'RECOVERABLE',
        compressible: true,
        reason: `File read (${lines} lines) — aggressive mode`,
      };
    }
  }

  if (item.type === 'terminal_output') {
    const lines = item.content.split('\n').length;
    const isLargeJson =
      (item.content.trim().startsWith('{') || item.content.trim().startsWith('[')) &&
      item.content.length > 1200;
    // Lower bar so live Agent sessions show opportunity / wrap savings sooner
    if ((lines > 40 || isLargeJson) && (mode === 'balanced' || mode === 'aggressive')) {
      return {
        level: 'RECOVERABLE',
        compressible: true,
        reason: `Large terminal output (${lines} lines)`,
      };
    }
    if (lines > 20 && mode === 'aggressive') {
      return {
        level: 'RECOVERABLE',
        compressible: true,
        reason: `Terminal output (${lines} lines) — aggressive mode`,
      };
    }
  }

  if (item.type === 'directory_listing') {
    const lines = item.content.split('\n').length;
    if (lines > 30 && (mode === 'balanced' || mode === 'aggressive')) {
      return {
        level: 'RECOVERABLE',
        compressible: true,
        reason: `Large directory listing (${lines} entries)`,
      };
    }
  }

  if (item.type === 'tool_output' && !item.metadata?.isDuplicate) {
    const lines = item.content.split('\n').length;
    const isJson = item.content.trim().startsWith('{') || item.content.trim().startsWith('[');
    if ((isJson && item.content.length > 1200) || lines > 60) {
      if (mode === 'balanced' || mode === 'aggressive') {
        return {
          level: 'RECOVERABLE',
          compressible: true,
          reason: `Large tool output (${lines} lines)`,
        };
      }
    }
    if (((isJson && item.content.length > 600) || lines > 30) && mode === 'aggressive') {
      return {
        level: 'RECOVERABLE',
        compressible: true,
        reason: `Tool output (${lines} lines) — aggressive mode`,
      };
    }
  }

  if (item.type === 'documentation' || item.type === 'log') {
    const lines = item.content.split('\n').length;
    if (lines > 60 && mode === 'balanced') {
      return {
        level: 'RECOVERABLE',
        compressible: true,
        reason: `Large ${item.type} (${lines} lines)`,
      };
    }
    if (mode === 'aggressive') {
      return {
        level: 'STALE',
        compressible: true,
        reason: 'Stale context — aggressive mode',
      };
    }
  }

  return {
    level: 'NORMAL',
    compressible: false,
    reason: 'Default — pass through',
  };
}

export function shouldCompress(
  classification: ClassificationResult,
  mode: OptimizationMode
): boolean {
  if (!classification.compressible) return false;
  if (classification.level === 'CRITICAL') return false;

  if (mode === 'safe') {
    return classification.level === 'DUPLICATE';
  }

  if (mode === 'balanced') {
    return ['DUPLICATE', 'RECOVERABLE'].includes(classification.level);
  }

  // aggressive
  return ['DUPLICATE', 'RECOVERABLE', 'STALE'].includes(classification.level);
}
