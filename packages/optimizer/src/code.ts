/**
 * AST-lite Code Skeleton compressor.
 * Preserves imports, exports, class/interface/type/function signatures with line numbers
 * while collapsing large implementation bodies so the model sees the entire file's API.
 */
export interface CodeSkeletonResult {
  compressed: string;
  totalLines: number;
  skeletonLines: number;
  usedSkeleton: boolean;
}

const CODE_SIGNATURE_RE =
  /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\s+\w+|class\s+\w+|interface\s+\w+|type\s+\w+|enum\s+\w+|const\s+\w+\s*=\s*(?:async\s+)?\(|def\s+\w+|func\s+\w+|pub\s+(?:fn|struct|enum|trait|impl)\s+\w+|fn\s+\w+|struct\s+\w+|impl\s+)/;

const IMPORT_RE = /^\s*(?:import\s+|from\s+\S+\s+import\s+|use\s+\S+;|package\s+\S+|#include\s+)/;

const LINE_PREFIX_RE = /^\s*\d+(?:→|\|\s?)/;

export function compressCodeSkeleton(
  content: string,
  maxFallbackHead = 40,
  maxFallbackTail = 20
): CodeSkeletonResult {
  const lines = content.split('\n');
  if (lines.length <= 60) {
    return {
      compressed: content,
      totalLines: lines.length,
      skeletonLines: lines.length,
      usedSkeleton: false,
    };
  }

  const imports: string[] = [];
  const signatures: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.replace(LINE_PREFIX_RE, '');
    const lineNum = i + 1;
    if (IMPORT_RE.test(line)) {
      imports.push(`L${lineNum}: ${line.trimEnd()}`);
    } else if (CODE_SIGNATURE_RE.test(line)) {
      signatures.push(`L${lineNum}: ${line.trimEnd()}`);
    }
  }

  if (signatures.length >= 3) {
    const parts: string[] = [];
    if (imports.length > 0) {
      const shownImports = imports.slice(0, 20);
      parts.push('--- imports ---', ...shownImports);
      if (imports.length > 20) {
        parts.push(`... (+${imports.length - 20} more imports)`);
      }
    }
    parts.push('--- symbols & signatures ---', ...signatures.slice(0, 80));
    if (signatures.length > 80) {
      parts.push(`... (+${signatures.length - 80} more symbols)`);
    }
    const tail = lines.slice(-10).join('\n');
    parts.push('--- tail ---', tail);

    const compressed = parts.join('\n');
    if (compressed.length < content.length * 0.85) {
      return {
        compressed,
        totalLines: lines.length,
        skeletonLines: compressed.split('\n').length,
        usedSkeleton: true,
      };
    }
  }

  const head = lines.slice(0, maxFallbackHead).join('\n');
  const tail = lines.length > maxFallbackHead + maxFallbackTail ? lines.slice(-maxFallbackTail).join('\n') : '';
  const fallback = `--- head ---\n${head}${tail ? `\n\n--- tail ---\n${tail}` : ''}`;

  return {
    compressed: fallback,
    totalLines: lines.length,
    skeletonLines: fallback.split('\n').length,
    usedSkeleton: false,
  };
}
