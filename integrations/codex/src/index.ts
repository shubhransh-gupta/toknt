import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { BaseAdapter, type AgentInfo, type ToolOutput } from '@toknt/adapters';
import { OptimizingAdapterWrapper } from '@toknt/adapters';

const require = createRequire(import.meta.url);

const CODEX_TOKNT_BEGIN = '# BEGIN toknt mcp';
const CODEX_TOKNT_END = '# END toknt mcp';

export class CodexAdapter extends BaseAdapter {
  readonly name = 'codex';
  private wrapper: OptimizingAdapterWrapper;

  constructor() {
    super();
    this.wrapper = new OptimizingAdapterWrapper();
  }

  async detect(): Promise<AgentInfo> {
    const configPath = join(homedir(), '.codex');
    let installed = false;
    try {
      await access(configPath);
      installed = true;
    } catch {
      // not installed
    }
    return { name: 'Codex', installed, configPath };
  }

  async install(): Promise<void> {
    const codexDir = join(homedir(), '.codex');
    const hookDir = join(codexDir, 'toknt');
    await mkdir(hookDir, { recursive: true });

    let mcpEntry: string | undefined;
    try {
      mcpEntry = require.resolve('@toknt/mcp-server');
    } catch {
      // optional
    }

    if (mcpEntry) {
      const tomlPath = join(codexDir, 'config.toml');
      let existing = '';
      try {
        existing = await readFile(tomlPath, 'utf-8');
      } catch {
        // new file
      }
      const stripped = stripCodexTokntBlock(existing);
      const block = [
        CODEX_TOKNT_BEGIN,
        '[mcp_servers.toknt]',
        `command = ${JSON.stringify(process.execPath)}`,
        `args = [${JSON.stringify(mcpEntry)}]`,
        CODEX_TOKNT_END,
      ].join('\n');
      const next = stripped.trimEnd() ? `${stripped.trimEnd()}\n\n${block}\n` : `${block}\n`;
      await writeFile(tomlPath, next, 'utf-8');
    }

    const config = {
      version: '2.0.0',
      provider: 'toknt',
      mcp: mcpEntry,
      proxy: 'Run `toknt wrap codex` or set OPENAI_BASE_URL=http://127.0.0.1:8787/v1',
    };

    await writeFile(join(hookDir, 'toknt.json'), JSON.stringify(config, null, 2));
  }

  async uninstall(): Promise<void> {
    const codexDir = join(homedir(), '.codex');
    const tomlPath = join(codexDir, 'config.toml');
    try {
      const existing = await readFile(tomlPath, 'utf-8');
      const stripped = stripCodexTokntBlock(existing);
      await writeFile(tomlPath, stripped ? `${stripped.trimEnd()}\n` : '', 'utf-8');
    } catch {
      // ignore
    }
    await rm(join(codexDir, 'toknt'), { recursive: true, force: true });
  }

  async interceptToolOutput(output: ToolOutput): Promise<ToolOutput> {
    return this.wrapper.processToolOutput(output);
  }
}

const CODEX_HOOK_SCRIPT = `#!/usr/bin/env node
import { OptimizingAdapterWrapper } from '@toknt/adapters';

const wrapper = new OptimizingAdapterWrapper();

export async function onToolResult(context) {
  const { toolName, result } = context;
  if (!result) return context;

  const optimized = await wrapper.processToolOutput({
    toolName,
    content: typeof result === 'string' ? result : JSON.stringify(result),
    metadata: context.metadata,
  });

  return { ...context, result: optimized.content };
}
`;

function stripCodexTokntBlock(toml: string): string {
  const re = new RegExp(`\\n?${CODEX_TOKNT_BEGIN}[\\s\\S]*?${CODEX_TOKNT_END}\\n?`, 'g');
  return toml.replace(re, '\n').trim();
}

export { CodexAdapter as default };
