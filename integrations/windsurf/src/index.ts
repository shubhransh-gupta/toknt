import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { BaseAdapter, type AgentInfo, type ToolOutput } from '@toknt/adapters';
import { OptimizingAdapterWrapper } from '@toknt/adapters';

const require = createRequire(import.meta.url);

const WINDSURF_DIRS = ['.windsurf', '.codeium/windsurf'];

export class WindsurfAdapter extends BaseAdapter {
  readonly name = 'windsurf';
  private wrapper: OptimizingAdapterWrapper;
  private configPath?: string;

  constructor() {
    super();
    this.wrapper = new OptimizingAdapterWrapper();
  }

  async detect(): Promise<AgentInfo> {
    for (const dir of WINDSURF_DIRS) {
      const configPath = join(homedir(), dir);
      try {
        await access(configPath);
        this.configPath = configPath;
        return { name: 'Windsurf', installed: true, configPath };
      } catch {
        // try next
      }
    }
    return { name: 'Windsurf', installed: false };
  }

  async install(): Promise<void> {
    const info = await this.detect();
    const base = info.configPath ?? join(homedir(), '.codeium', 'windsurf');
    const hookDir = join(base, 'toknt');
    await mkdir(hookDir, { recursive: true });

    let mcpEntry: string | undefined;
    try {
      mcpEntry = require.resolve('@toknt/mcp-server');
    } catch {
      // optional
    }

    if (mcpEntry) {
      const mcpPath = join(base, 'mcp_config.json');
      let existing: { mcpServers?: Record<string, unknown>; [k: string]: unknown } = {};
      try {
        existing = JSON.parse(await readFile(mcpPath, 'utf-8'));
      } catch {
        // new file
      }
      const mcpServers =
        existing.mcpServers && typeof existing.mcpServers === 'object' ? { ...existing.mcpServers } : {};
      mcpServers.toknt = {
        command: process.execPath,
        args: [mcpEntry],
      };
      await writeFile(mcpPath, `${JSON.stringify({ ...existing, mcpServers }, null, 2)}\n`, 'utf-8');
    }

    const config = {
      version: '2.0.0',
      provider: 'toknt',
      mcp: mcpEntry,
    };

    await writeFile(join(hookDir, 'toknt.json'), JSON.stringify(config, null, 2));
  }

  async uninstall(): Promise<void> {
    for (const dir of WINDSURF_DIRS) {
      const base = join(homedir(), dir);
      const mcpPath = join(base, 'mcp_config.json');
      try {
        const existing = JSON.parse(await readFile(mcpPath, 'utf-8'));
        if (existing.mcpServers && typeof existing.mcpServers === 'object') {
          delete existing.mcpServers.toknt;
          await writeFile(mcpPath, `${JSON.stringify(existing, null, 2)}\n`, 'utf-8');
        }
      } catch {
        // ignore
      }
      await rm(join(base, 'toknt'), { recursive: true, force: true });
    }
  }

  async interceptToolOutput(output: ToolOutput): Promise<ToolOutput> {
    return this.wrapper.processToolOutput(output);
  }
}

const WINDSURF_HOOK_SCRIPT = `#!/usr/bin/env node
import { OptimizingAdapterWrapper } from '@toknt/adapters';

const wrapper = new OptimizingAdapterWrapper();

export async function afterToolCall(event) {
  if (!event?.output) return event;
  const optimized = await wrapper.processToolOutput({
    toolName: event.toolName ?? 'unknown',
    content: typeof event.output === 'string' ? event.output : JSON.stringify(event.output),
    path: event.path,
    metadata: event.metadata,
  });
  return { ...event, output: optimized.content, toknt: optimized.metadata?.toknt };
}
`;

export { WindsurfAdapter as default };
