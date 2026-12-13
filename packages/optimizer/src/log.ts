/**
 * Log & stacktrace compressor.
 * Deduplicates repetitive log lines while preserving errors, warnings, and stack traces.
 */
export interface LogCompressionResult {
  compressed: string;
  totalLines: number;
  keptLines: number;
  dedupedCount: number;
}

const PRIORITY_LINE_RE = /\b(error|fatal|exception|panic|fail|failed|warn|warning|traceback|caused by)\b|^\s+at\s+/i;
const TIMESTAMP_RE = /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g;
const HEX_UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b0x[0-9a-f]+\b/gi;

function normalizeLogLine(line: string): string {
  return line
    .replace(TIMESTAMP_RE, '<TS>')
    .replace(HEX_UUID_RE, '<ID>')
    .replace(/\b\d+\b/g, '<N>')
    .trim();
}

export function compressLogOutput(content: string, maxLines = 45): LogCompressionResult {
  const lines = content.split('\n');
  if (lines.length <= maxLines) {
    return {
      compressed: content,
      totalLines: lines.length,
      keptLines: lines.length,
      dedupedCount: 0,
    };
  }

  const seen = new Map<string, { firstIdx: number; count: number; sample: string; priority: boolean }>();
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    const isPriority = PRIORITY_LINE_RE.test(raw);
    const key = isPriority ? `P:${i}:${raw.trim()}` : `N:${normalizeLogLine(raw)}`;
    const existing = seen.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      seen.set(key, { firstIdx: i, count: 1, sample: raw, priority: isPriority });
    }
  }

  const priorityEntries = [...seen.values()].filter((e) => e.priority);
  const normalEntries = [...seen.values()].filter((e) => !e.priority);

  const selected: Array<{ firstIdx: number; text: string }> = [];
  for (const entry of priorityEntries.slice(0, Math.floor(maxLines * 0.7))) {
    selected.push({ firstIdx: entry.firstIdx, text: entry.sample });
  }

  const remainingBudget = Math.max(5, maxLines - selected.length);
  // Keep head and tail of normal entries + high-frequency summary
  const headCount = Math.ceil(remainingBudget / 2);
  const tailCount = Math.floor(remainingBudget / 2);
  const pickedNormal = [
    ...normalEntries.slice(0, headCount),
    ...normalEntries.slice(Math.max(headCount, normalEntries.length - tailCount)),
  ];

  for (const entry of pickedNormal) {
    const suffix = entry.count > 1 ? ` [×${entry.count}]` : '';
    selected.push({ firstIdx: entry.firstIdx, text: `${entry.sample}${suffix}` });
  }

  selected.sort((a, b) => a.firstIdx - b.firstIdx);
  const compressed = selected.map((s) => s.text).join('\n');

  return {
    compressed,
    totalLines: lines.length,
    keptLines: selected.length,
    dedupedCount: lines.length - selected.length,
  };
}
