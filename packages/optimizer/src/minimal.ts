import { buildCodebaseGraph, type CodebaseGraph } from './graph.js';

export const MINIMAL_DECISION_LADDER_RULE = `# Tokn't Minimalism & Context-Efficiency Rules

Before creating files, abstractions, or verbose prose, walk this decision ladder:
1. Reuse existing code: Check \`toknt_map\` first. Do not duplicate utilities, types, or helpers that already exist.
2. Standard library & native features first: Prefer built-in Node/Web/language APIs over new dependencies or wrapper classes.
3. Minimum viable change: Edit existing files rather than spinning up new boilerplate directories or single-use abstractions.
4. Keep output concise: Omit repetitive recap, filler prose, and unchanged code blocks.
5. Never trim safety: Always preserve input validation, auth/trust-boundary checks, error handling, and accessibility.
6. Read smartly: Use \`toknt_map\` before \`grep\`/\`find\`, \`toknt_read\` with line ranges for targeted edits, and \`toknt_recall\` only when full cached output is needed.
`;

export interface BloatFinding {
  kind: 'orphan_file' | 'tiny_wrapper' | 'oversized_file';
  path: string;
  lines: number;
  detail: string;
}

export interface BloatAuditReport {
  rootDir: string;
  totalFiles: number;
  findings: BloatFinding[];
  orphanFiles: number;
  tinyWrappers: number;
  oversizedFiles: number;
}

const ENTRYPOINT_RE = /(?:^|\/)(?:index|main|cli|app|server|extension)\.[cm]?[jt]sx?$|\.test\.[cm]?[jt]sx?$|\.spec\.[cm]?[jt]sx?$/i;

export async function auditCodebaseBloat(
  rootDir: string,
  existingGraph?: CodebaseGraph
): Promise<BloatAuditReport> {
  const graph = existingGraph ?? (await buildCodebaseGraph(rootDir));
  const findings: BloatFinding[] = [];

  for (const node of Object.values(graph.files)) {
    const isEntry = ENTRYPOINT_RE.test(node.path);

    if (!isEntry && node.dependents.length === 0 && node.symbols.length > 0) {
      findings.push({
        kind: 'orphan_file',
        path: node.path,
        lines: node.lines,
        detail: `0 internal dependents (${node.symbols.length} symbols)`,
      });
    }

    if (!isEntry && node.lines > 0 && node.lines <= 18 && node.symbols.length <= 2) {
      findings.push({
        kind: 'tiny_wrapper',
        path: node.path,
        lines: node.lines,
        detail: `Small wrapper (${node.lines}L, ${node.symbols.length} symbols) — candidate to inline`,
      });
    }

    if (node.lines >= 450) {
      findings.push({
        kind: 'oversized_file',
        path: node.path,
        lines: node.lines,
        detail: `Large file (${node.lines}L) — consider splitting or using toknt_read ranges`,
      });
    }
  }

  findings.sort((a, b) => b.lines - a.lines);

  return {
    rootDir: graph.rootDir,
    totalFiles: graph.totalFiles,
    findings,
    orphanFiles: findings.filter((f) => f.kind === 'orphan_file').length,
    tinyWrappers: findings.filter((f) => f.kind === 'tiny_wrapper').length,
    oversizedFiles: findings.filter((f) => f.kind === 'oversized_file').length,
  };
}

export function formatBloatAuditReport(report: BloatAuditReport, limit = 20): string {
  const lines = [
    `BLOAT AUDIT (${report.rootDir})`,
    `Scanned: ${report.totalFiles} files | Orphans: ${report.orphanFiles} | Tiny wrappers: ${report.tinyWrappers} | Oversized (>=450L): ${report.oversizedFiles}`,
  ];

  if (report.findings.length === 0) {
    lines.push('No bloat findings detected.');
    return lines.join('\n');
  }

  lines.push('', 'Top findings:');
  for (const f of report.findings.slice(0, limit)) {
    lines.push(`- [${f.kind}] ${f.path} (${f.lines}L) — ${f.detail}`);
  }
  if (report.findings.length > limit) {
    lines.push(`... (+${report.findings.length - limit} more findings)`);
  }

  return lines.join('\n');
}
