import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { BaseAdapter, OptimizingAdapterWrapper, type AgentInfo, type ToolOutput } from '@toknt/adapters';

const require = createRequire(import.meta.url);

export class AntigravityAdapter extends BaseAdapter {
  readonly name = 'antigravity';
  private wrapper: OptimizingAdapterWrapper;
  private agyDir: string;

  constructor(agyDir?: string) {
    super();
    this.wrapper = new OptimizingAdapterWrapper();
    this.agyDir = agyDir ?? join(homedir(), '.gemini', 'antigravity');
  }

  async detect(): Promise<AgentInfo> {
    let installed = false;
    try {
      await access(this.agyDir);
      installed = true;
    } catch {
      // not installed
    }
    return { name: 'Antigravity', installed, configPath: this.agyDir };
  }

  async install(): Promise<void> {
    const tokntDir = join(this.agyDir, 'toknt');
    await mkdir(tokntDir, { recursive: true });

    let mcpEntry: string | undefined;
    try {
      mcpEntry = require.resolve('@toknt/mcp-server');
    } catch {
      // optional
    }

    if (mcpEntry) {
      const mcpPath = join(this.agyDir, 'mcp_config.json');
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

    await writeFile(
      join(tokntDir, 'toknt.json'),
      JSON.stringify({ version: '2.0.0', provider: 'toknt', mcp: mcpEntry }, null, 2),
      'utf-8'
    );
    await writeFile(
      join(tokntDir, 'toknt-minimal.md'),
      [
        "# Tokn't Minimalism & Context-Efficiency Rules",
        '',
        '1. Query `toknt_map` before broad `grep`/`find` scans.',
        '2. Use `toknt_read` with line ranges for large files and `toknt_recall` only when full cached output is needed.',
        '3. Reuse existing code, prefer standard-library APIs, avoid single-use wrappers, and keep output concise.',
        '4. Never trim validation, auth/trust boundaries, error handling, or accessibility.',
      ].join('\n'),
      'utf-8'
    );
  }

  async uninstall(): Promise<void> {
    const mcpPath = join(this.agyDir, 'mcp_config.json');
    try {
      const existing = JSON.parse(await readFile(mcpPath, 'utf-8'));
      if (existing.mcpServers && typeof existing.mcpServers === 'object') {
        delete existing.mcpServers.toknt;
        await writeFile(mcpPath, `${JSON.stringify(existing, null, 2)}\n`, 'utf-8');
      }
    } catch {
      // ignore
    }
    await rm(join(this.agyDir, 'toknt'), { recursive: true, force: true });
  }

  async interceptToolOutput(output: ToolOutput): Promise<ToolOutput> {
    return this.wrapper.processToolOutput(output);
  }
}

export { AntigravityAdapter as default };
