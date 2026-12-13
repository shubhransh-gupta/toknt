import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, afterEach } from 'vitest';
import { ClaudeAdapter } from './index.js';

describe('ClaudeAdapter.install', () => {
  let tmpDir = '';

  afterEach(async () => {
    if (tmpDir) {
      await rm(tmpDir, { recursive: true, force: true });
      tmpDir = '';
    }
  });

  it('registers PreToolUse and PostToolUse in settings.json and MCP in claude.json, then uninstalls cleanly', async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'toknt-claude-test-'));
    const claudeDir = join(tmpDir, '.claude');
    const claudeJsonPath = join(tmpDir, '.claude.json');

    const adapter = new ClaudeAdapter({
      claudeDir,
      claudeJsonPath,
      adaptersEntry: '/fake/adapters/index.js',
      mcpEntry: '/fake/mcp/index.js',
    });

    await adapter.install();

    const settings = JSON.parse(await readFile(join(claudeDir, 'settings.json'), 'utf-8'));
    expect(settings.hooks.PreToolUse).toHaveLength(1);
    expect(settings.hooks.PreToolUse[0].matcher).toBe('Bash');
    expect(settings.hooks.PostToolUse).toHaveLength(1);
    expect(settings.hooks.SessionStart).toHaveLength(1);

    const claudeJson = JSON.parse(await readFile(claudeJsonPath, 'utf-8'));
    expect(claudeJson.mcpServers.toknt.args).toEqual(['/fake/mcp/index.js']);

    await adapter.uninstall();

    const settingsAfter = JSON.parse(await readFile(join(claudeDir, 'settings.json'), 'utf-8'));
    expect(settingsAfter.hooks.PreToolUse).toHaveLength(0);
    expect(settingsAfter.hooks.PostToolUse).toHaveLength(0);
    expect(settingsAfter.hooks.SessionStart).toHaveLength(0);

    const claudeJsonAfter = JSON.parse(await readFile(claudeJsonPath, 'utf-8'));
    expect(claudeJsonAfter.mcpServers.toknt).toBeUndefined();
  });
});
