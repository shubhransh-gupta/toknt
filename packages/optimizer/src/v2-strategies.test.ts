import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, afterEach } from 'vitest';
import { compressJsonPayload } from './json.js';
import { compressLogOutput } from './log.js';
import { compressCodeSkeleton } from './code.js';
import { buildCodebaseGraph, queryCodebaseGraph } from './graph.js';
import { auditCodebaseBloat } from './minimal.js';

describe('v2 optimizer strategies', () => {
  let tmpDir = '';

  afterEach(async () => {
    if (tmpDir) {
      await rm(tmpDir, { recursive: true, force: true });
      tmpDir = '';
    }
  });

  it('compacts large JSON arrays and long strings while preserving schema', () => {
    const raw = JSON.stringify({
      status: 'ok',
      records: Array.from({ length: 30 }, (_, i) => ({
        id: i,
        payload: 'X'.repeat(240),
      })),
    });

    const res = compressJsonPayload(raw);
    expect(res).not.toBeNull();
    expect(res!.compressedBytes).toBeLessThan(raw.length * 0.4);
    expect(res!.compressed).toContain('+25 more items');
    expect(res!.compressed).toContain('"status": "ok"');
  });

  it('deduplicates repetitive log lines while preserving errors', () => {
    const lines = [
      ...Array.from({ length: 60 }, (_, i) => `2026-12-13T10:00:${String(i % 60).padStart(2, '0')}Z INFO Processing item ${i}`),
      '2026-12-13T10:01:01Z ERROR Database connection refused at pool.ts:42',
      ...Array.from({ length: 20 }, (_, i) => `2026-12-13T10:01:${String(i % 60).padStart(2, '0')}Z INFO Heartbeat ok`),
    ];

    const res = compressLogOutput(lines.join('\n'));
    expect(res.keptLines).toBeLessThan(lines.length);
    expect(res.compressed).toContain('ERROR Database connection refused');
    expect(res.compressed).toContain('[×');
  });

  it('extracts AST-lite code skeleton for large source files', () => {
    const code = [
      "import { readFile } from 'node:fs/promises';",
      "import { join } from 'node:path';",
      '',
      'export interface User { id: string; name: string; }',
      'export function findUser(id: string) {',
      ...Array.from({ length: 25 }, (_, i) => `  const step${i} = ${i};`),
      '  return null;',
      '}',
      'export function updateUser(id: string, name: string) {',
      ...Array.from({ length: 25 }, (_, i) => `  const u${i} = ${i};`),
      '  return true;',
      '}',
      'export class UserService {',
      ...Array.from({ length: 20 }, (_, i) => `  // detail ${i}`),
      '}',
    ].join('\n');

    const res = compressCodeSkeleton(code);
    expect(res.usedSkeleton).toBe(true);
    expect(res.compressed).toContain('findUser');
    expect(res.compressed).toContain('updateUser');
    expect(res.compressed).toContain('UserService');
    expect(res.compressed.length).toBeLessThan(code.length * 0.6);
  });

  it('builds and queries a local codebase knowledge graph', async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'toknt-graph-test-'));
    await mkdir(join(tmpDir, 'src'), { recursive: true });
    await writeFile(
      join(tmpDir, 'src', 'auth.ts'),
      'export function verifyToken(t: string) { return Boolean(t); }\n'
    );
    await writeFile(
      join(tmpDir, 'src', 'server.ts'),
      "import { verifyToken } from './auth.js';\nexport function startServer() { return verifyToken('a'); }\n"
    );

    const graph = await buildCodebaseGraph(tmpDir);
    expect(graph.totalFiles).toBe(2);
    expect(graph.totalEdges).toBe(1);
    expect(graph.files['src/auth.ts'].dependents).toEqual(['src/server.ts']);

    const queryOut = queryCodebaseGraph(graph, 'verifyToken');
    expect(queryOut).toContain('src/auth.ts');
    expect(queryOut).toContain('verifyToken@L1');
  });

  it('audits codebase bloat (orphans and tiny wrappers)', async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'toknt-bloat-test-'));
    await mkdir(join(tmpDir, 'src'), { recursive: true });
    await writeFile(join(tmpDir, 'src', 'wrapper.ts'), 'export const wrap = (x: number) => x + 1;\n');

    const report = await auditCodebaseBloat(tmpDir);
    expect(report.orphanFiles).toBe(1);
    expect(report.tinyWrappers).toBe(1);
  });
});
