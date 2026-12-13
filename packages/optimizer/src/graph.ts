import { readdir, readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative, extname, dirname } from 'node:path';

export interface GraphSymbol {
  name: string;
  kind: 'function' | 'class' | 'interface' | 'type' | 'enum' | 'const' | 'method';
  line: number;
  exported: boolean;
}

export interface GraphFileNode {
  path: string;
  language: string;
  lines: number;
  bytes: number;
  imports: string[];
  dependents: string[];
  symbols: GraphSymbol[];
}

export interface CodebaseGraph {
  version: string;
  rootDir: string;
  builtAt: string;
  totalFiles: number;
  totalSymbols: number;
  totalEdges: number;
  files: Record<string, GraphFileNode>;
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.toknt',
]);

const EXT_TO_LANG: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.swift': 'swift',
};

function extractImports(content: string, lang: string): string[] {
  const imports = new Set<string>();
  const lines = content.split('\n');
  for (const line of lines) {
    if (lang === 'typescript' || lang === 'javascript') {
      const m = line.match(/(?:import|export)\s+.*?from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/);
      const spec = m?.[1] ?? m?.[2];
      if (spec) imports.add(spec);
    } else if (lang === 'python') {
      const m = line.match(/^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))/);
      const spec = m?.[1] ?? m?.[2];
      if (spec) imports.add(spec);
    } else if (lang === 'go') {
      const m = line.match(/^\s*(?:import\s+)?"([^"]+)"/);
      if (m?.[1]) imports.add(m[1]);
    } else if (lang === 'rust') {
      const m = line.match(/^\s*use\s+([^;{]+)/);
      if (m?.[1]) imports.add(m[1].trim());
    }
  }
  return [...imports];
}

function extractSymbols(content: string, lang: string): GraphSymbol[] {
  const symbols: GraphSymbol[] = [];
  const lines = content.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    if (lang === 'typescript' || lang === 'javascript') {
      const m = line.match(
        /^\s*(export\s+(?:default\s+)?)?(?:async\s+)?(function|class|interface|type|enum|const)\s+([A-Za-z_$][\w$]*)/
      );
      if (m) {
        const exported = Boolean(m[1]);
        const kind = m[2] as GraphSymbol['kind'];
        const name = m[3];
        if (kind !== 'const' || exported) {
          symbols.push({ name, kind, line: lineNum, exported });
        }
      }
    } else if (lang === 'python') {
      const m = line.match(/^(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/);
      if (m) {
        symbols.push({
          name: m[2],
          kind: m[1] === 'class' ? 'class' : 'function',
          line: lineNum,
          exported: !m[2].startsWith('_'),
        });
      }
    } else if (lang === 'go') {
      const m = line.match(/^func\s+(?:\([^)]+\)\s+)?([A-Za-z_]\w*)|^type\s+([A-Za-z_]\w*)\s+(struct|interface)/);
      if (m) {
        const name = m[1] ?? m[2];
        const kind: GraphSymbol['kind'] = m[3] === 'interface' ? 'interface' : m[3] === 'struct' ? 'class' : 'function';
        symbols.push({
          name,
          kind,
          line: lineNum,
          exported: /^[A-Z]/.test(name),
        });
      }
    } else if (lang === 'rust') {
      const m = line.match(/^\s*(pub\s+)?(?:async\s+)?(fn|struct|enum|trait)\s+([A-Za-z_]\w*)/);
      if (m) {
        const rawKind = m[2];
        const kind: GraphSymbol['kind'] =
          rawKind === 'fn' ? 'function' : rawKind === 'struct' ? 'class' : rawKind === 'trait' ? 'interface' : 'enum';
        symbols.push({
          name: m[3],
          kind,
          line: lineNum,
          exported: Boolean(m[1]),
        });
      }
    }
  }

  return symbols;
}

function resolveRelativeImport(fromFile: string, spec: string, allFiles: Set<string>): string | null {
  if (!spec.startsWith('.')) return null;
  const base = join(dirname(fromFile), spec).replace(/\\/g, '/');
  const candidates = [
    base,
    base.replace(/\.(js|mjs|cjs)$/, '.ts'),
    base.replace(/\.(js|mjs|cjs)$/, '.tsx'),
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
    `${base}/index.js`,
  ];
  for (const candidate of candidates) {
    if (allFiles.has(candidate)) return candidate;
  }
  return null;
}

async function walkSourceFiles(dir: string, rootDir: string, out: string[], maxFiles: number): Promise<void> {
  if (out.length >= maxFiles) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (out.length >= maxFiles) break;
    if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkSourceFiles(full, rootDir, out, maxFiles);
    } else if (entry.isFile()) {
      const ext = extname(entry.name).toLowerCase();
      if (EXT_TO_LANG[ext]) {
        out.push(relative(rootDir, full).replace(/\\/g, '/'));
      }
    }
  }
}

export async function buildCodebaseGraph(
  rootDir: string,
  options: { maxFiles?: number } = {}
): Promise<CodebaseGraph> {
  const maxFiles = options.maxFiles ?? 2500;
  const relFiles: string[] = [];
  await walkSourceFiles(rootDir, rootDir, relFiles, maxFiles);
  const fileSet = new Set(relFiles);

  const files: Record<string, GraphFileNode> = {};
  let totalSymbols = 0;

  for (const relPath of relFiles) {
    const fullPath = join(rootDir, relPath);
    try {
      const info = await stat(fullPath);
      if (info.size > 512_000) continue;
      const content = await readFile(fullPath, 'utf-8');
      const lang = EXT_TO_LANG[extname(relPath).toLowerCase()] ?? 'unknown';
      const symbols = extractSymbols(content, lang);
      const rawImports = extractImports(content, lang);
      totalSymbols += symbols.length;

      files[relPath] = {
        path: relPath,
        language: lang,
        lines: content.split('\n').length,
        bytes: info.size,
        imports: rawImports,
        dependents: [],
        symbols,
      };
    } catch {
      // ignore unreadable files
    }
  }

  let totalEdges = 0;
  for (const [relPath, node] of Object.entries(files)) {
    const resolvedImports: string[] = [];
    for (const spec of node.imports) {
      const target = resolveRelativeImport(relPath, spec, fileSet);
      if (target && files[target]) {
        resolvedImports.push(target);
        if (!files[target].dependents.includes(relPath)) {
          files[target].dependents.push(relPath);
          totalEdges += 1;
        }
      } else {
        resolvedImports.push(spec);
      }
    }
    node.imports = resolvedImports;
  }

  return {
    version: '2.0.0',
    rootDir,
    builtAt: new Date().toISOString(),
    totalFiles: Object.keys(files).length,
    totalSymbols,
    totalEdges,
    files,
  };
}

export function getGraphStoragePath(baseDir: string, rootDir: string): string {
  const hash = createHash('sha256').update(rootDir).digest('hex').slice(0, 12);
  return join(baseDir, 'graphs', `${hash}.json`);
}

export async function saveCodebaseGraph(baseDir: string, graph: CodebaseGraph): Promise<string> {
  const path = getGraphStoragePath(baseDir, graph.rootDir);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(graph, null, 2), 'utf-8');
  return path;
}

export async function loadCodebaseGraph(baseDir: string, rootDir: string): Promise<CodebaseGraph | null> {
  try {
    const raw = await readFile(getGraphStoragePath(baseDir, rootDir), 'utf-8');
    return JSON.parse(raw) as CodebaseGraph;
  } catch {
    return null;
  }
}

export function queryCodebaseGraph(graph: CodebaseGraph, query: string, limit = 12): string {
  const q = query.trim().toLowerCase();
  if (!q) return getGraphOverview(graph);

  const scored: Array<{ score: number; node: GraphFileNode; matchedSymbols: GraphSymbol[] }> = [];

  for (const node of Object.values(graph.files)) {
    let score = 0;
    if (node.path.toLowerCase().includes(q)) score += 10;
    const matchedSymbols = node.symbols.filter((s) => s.name.toLowerCase().includes(q));
    score += matchedSymbols.length * 6;
    if (node.imports.some((i) => i.toLowerCase().includes(q))) score += 3;

    if (score > 0) {
      scored.push({ score, node, matchedSymbols });
    }
  }

  scored.sort((a, b) => b.score - a.score || b.node.dependents.length - a.node.dependents.length);
  const top = scored.slice(0, limit);

  if (top.length === 0) {
    return `No graph matches for "${query}" across ${graph.totalFiles} indexed files.`;
  }

  const lines = [`GRAPH QUERY: "${query}" (${top.length}/${scored.length} matches)`];
  for (const { node, matchedSymbols } of top) {
    const syms = (matchedSymbols.length > 0 ? matchedSymbols : node.symbols.slice(0, 6))
      .map((s) => `${s.kind} ${s.name}@L${s.line}`)
      .join(', ');
    lines.push(
      `- ${node.path} (${node.lines}L, deps=${node.imports.length}, usedBy=${node.dependents.length})${syms ? `\n  symbols: ${syms}` : ''}`
    );
    if (node.dependents.length > 0) {
      lines.push(`  usedBy: ${node.dependents.slice(0, 5).join(', ')}`);
    }
  }

  return lines.join('\n');
}

export function getGraphOverview(graph: CodebaseGraph): string {
  const hubs = Object.values(graph.files)
    .sort((a, b) => b.dependents.length - a.dependents.length)
    .slice(0, 10);

  const dirs = new Map<string, number>();
  for (const path of Object.keys(graph.files)) {
    const topDir = path.includes('/') ? path.split('/')[0] : '(root)';
    dirs.set(topDir, (dirs.get(topDir) ?? 0) + 1);
  }

  const dirSummary = [...dirs.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([d, c]) => `${d}/ (${c})`)
    .join(', ');

  const hubSummary = hubs
    .map((h) => `- ${h.path} (${h.lines}L, ${h.symbols.length} symbols, ${h.dependents.length} dependents)`)
    .join('\n');

  return [
    `CODEBASE GRAPH (${graph.rootDir})`,
    `Files: ${graph.totalFiles} | Symbols: ${graph.totalSymbols} | Edges: ${graph.totalEdges}`,
    `Areas: ${dirSummary}`,
    `Hub files:`,
    hubSummary,
  ].join('\n');
}
