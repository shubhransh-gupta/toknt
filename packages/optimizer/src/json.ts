/**
 * Headroom-style structural JSON compressor.
 * Preserves keys and schema while compacting large arrays and verbose string values.
 */
export interface JsonCompressionResult {
  compressed: string;
  originalBytes: number;
  compressedBytes: number;
  itemCount?: number;
}

function compactValue(
  value: unknown,
  maxArrayItems: number,
  maxStringLength: number,
  depth = 0
): unknown {
  if (depth > 8) return '[...nested]';

  if (typeof value === 'string') {
    if (value.length <= maxStringLength) return value;
    return `${value.slice(0, maxStringLength)}... (+${value.length - maxStringLength} chars)`;
  }

  if (Array.isArray(value)) {
    if (value.length <= maxArrayItems) {
      return value.map((item) => compactValue(item, maxArrayItems, maxStringLength, depth + 1));
    }
    const kept = value
      .slice(0, maxArrayItems)
      .map((item) => compactValue(item, maxArrayItems, maxStringLength, depth + 1));
    kept.push(`... (+${value.length - maxArrayItems} more items, ${value.length} total)`);
    return kept;
  }

  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>);
    const maxKeys = 40;
    for (let i = 0; i < Math.min(entries.length, maxKeys); i++) {
      const [k, v] = entries[i];
      out[k] = compactValue(v, maxArrayItems, maxStringLength, depth + 1);
    }
    if (entries.length > maxKeys) {
      out['__truncated_keys__'] = `+${entries.length - maxKeys} more keys`;
    }
    return out;
  }

  return value;
}

export function isLikelyJson(content: string): boolean {
  const trimmed = content.trim();
  return (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  );
}

export function compressJsonPayload(
  content: string,
  maxArrayItems = 5,
  maxStringLength = 160
): JsonCompressionResult | null {
  if (!isLikelyJson(content)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }

  const compacted = compactValue(parsed, maxArrayItems, maxStringLength);
  const compressed = JSON.stringify(compacted, null, 2);

  // Only use if we actually achieved meaningful reduction
  if (compressed.length >= content.length * 0.8) {
    return null;
  }

  return {
    compressed,
    originalBytes: content.length,
    compressedBytes: compressed.length,
    itemCount: Array.isArray(parsed) ? parsed.length : undefined,
  };
}
