import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, afterEach } from 'vitest';
import { SessionReplayStore } from './replay-store.js';

describe('SessionReplayStore', () => {
  let tmpDir = '';

  afterEach(async () => {
    if (tmpDir) {
      await rm(tmpDir, { recursive: true, force: true });
      tmpDir = '';
    }
  });

  it('appends and reads session replay entries and returns latest session', async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'toknt-replay-test-'));
    const store = new SessionReplayStore(tmpDir);

    await store.append({
      at: '2026-12-13T06:00:00.000Z',
      sessionId: 'sess-1',
      itemId: 'item-1',
      type: 'terminal_output',
      toolName: 'Bash',
      optimized: true,
      strategy: 'terminal_output',
      originalTokens: 1200,
      optimizedTokens: 140,
      savedTokens: 1060,
      recallUri: 'toknt://output/abc123',
    });

    const entries = await store.readSession('sess-1');
    expect(entries).toHaveLength(1);
    expect(entries[0].strategy).toBe('terminal_output');
    expect(entries[0].recallUri).toBe('toknt://output/abc123');

    const latest = await store.readLastSession();
    expect(latest?.sessionId).toBe('sess-1');
    expect(latest?.entries).toHaveLength(1);
  });
});
