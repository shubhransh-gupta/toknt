import { writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { AntigravityAdapter } from '@toknt/integration-antigravity';
import { ClaudeAdapter } from '@toknt/integration-claude';
import { CodexAdapter } from '@toknt/integration-codex';
import { CursorAdapter } from '@toknt/integration-cursor';
import { WindsurfAdapter } from '@toknt/integration-windsurf';
import { detectAgents, printBanner, getCache } from '../utils.js';

export async function installCommand(): Promise<void> {
  printBanner();
  const agents = await detectAgents();
  const installed = agents.filter((a) => a.installed);

  console.log('Detected agents:\n');
  for (const agent of agents) {
    console.log(`  ${agent.installed ? '✓' : '✗'} ${agent.name}`);
  }

  if (installed.length === 0) {
    console.log('\nNo supported agents detected (Claude Code, Cursor, Codex, Windsurf, Antigravity).');
    console.log('You can still use Tokn\'t right now via:');
    console.log('  toknt verify           # self-test local proxy & compression');
    console.log('  toknt proxy            # local Anthropic/OpenAI HTTP proxy\n');
    return;
  }

  console.log('\nInstalling Tokn\'t for all detected agents...\n');

  for (const agent of installed) {
    await installAgent(agent.id);
  }

  const cache = getCache();
  await cache.ensureDirs();
  await cache.saveConfig({
    integrations: Object.fromEntries(installed.map((a) => [a.id, true])),
  });

  console.log('\n✓ Tokn\'t installed successfully.');
  console.log(`  Cache: ${cache.getBaseDir()}`);
  console.log('  Mode: balanced (default — compresses duplicates, test logs, JSON, large files)');
  console.log('  Next: run `toknt verify` to confirm live compression, or `toknt wrap -- claude`\n');
}

export async function installAgentCommand(agent: string): Promise<void> {
  printBanner();
  await installAgent(agent);
  const cache = getCache();
  await cache.ensureDirs();
  const config = await cache.getConfig();
  const updatedIntegrations =
    agent === 'all'
      ? {
          ...config.integrations,
          claude: true,
          cursor: true,
          codex: true,
          windsurf: true,
          antigravity: true,
        }
      : { ...config.integrations, [agent]: true };
  await cache.saveConfig({ integrations: updatedIntegrations });
  console.log(`\n✓ Tokn\'t installed for ${agent}.\n`);
}

async function installAgent(agentId: string): Promise<void> {
  const valid = ['claude', 'cursor', 'codex', 'windsurf', 'antigravity', 'all'];
  if (!valid.includes(agentId)) {
    console.error(`Unknown agent: ${agentId}`);
    console.error('Supported: claude, cursor, codex, windsurf, antigravity, all');
    process.exit(1);
  }

  const agents =
    agentId === 'all' ? ['claude', 'cursor', 'codex', 'windsurf', 'antigravity'] : [agentId];

  for (const id of agents) {
    if (id === 'cursor') {
      const adapter = new CursorAdapter();
      await adapter.install();
      const { mode } = await getCache().getConfig();
      const hookDir = getHookDir(id);
      const configPath = join(hookDir, 'toknt.json');
      try {
        const existing = JSON.parse(await readFile(configPath, 'utf-8'));
        await writeFile(
          configPath,
          JSON.stringify({ ...existing, mode, provider: 'toknt', version: '2.0.0' }, null, 2)
        );
      } catch {
        // adapter.install already wrote toknt.json
      }
      console.log(`  → Configured ${id} integration (hooks + MCP)`);
      console.log(`     Hooks: ${join(homedir(), '.cursor', 'hooks.json')}`);
      console.log(`     MCP:   ${join(homedir(), '.cursor', 'mcp.json')}`);
      continue;
    }

    if (id === 'claude') {
      const adapter = new ClaudeAdapter();
      await adapter.install();
      console.log(`  → Configured claude integration (hooks + MCP)`);
      console.log(`     Settings: ${join(homedir(), '.claude', 'settings.json')}`);
      console.log(`     MCP:      ${join(homedir(), '.claude.json')}`);
      continue;
    }

    if (id === 'codex') {
      const adapter = new CodexAdapter();
      await adapter.install();
      console.log(`  → Configured codex integration (MCP + proxy ready)`);
      console.log(`     Config: ${join(homedir(), '.codex', 'config.toml')}`);
      continue;
    }

    if (id === 'windsurf') {
      const adapter = new WindsurfAdapter();
      await adapter.install();
      console.log(`  → Configured windsurf integration (MCP)`);
      continue;
    }

    if (id === 'antigravity') {
      const adapter = new AntigravityAdapter();
      await adapter.install();
      console.log(`  → Configured antigravity integration (MCP)`);
      console.log(`     MCP: ${join(homedir(), '.gemini', 'antigravity', 'mcp_config.json')}`);
      continue;
    }
  }
}

function getHookDir(agent: string): string {
  switch (agent) {
    case 'claude':
      return join(homedir(), '.claude', 'toknt');
    case 'cursor':
      return join(homedir(), '.cursor', 'toknt');
    case 'codex':
      return join(homedir(), '.codex', 'toknt');
    case 'windsurf':
      return join(homedir(), '.windsurf', 'toknt');
    case 'antigravity':
      return join(homedir(), '.gemini', 'antigravity', 'toknt');
    default:
      return join(homedir(), '.toknt', agent);
  }
}

export async function isInstalled(agent: string): Promise<boolean> {
  try {
    if (agent === 'windsurf') {
      try {
        await readFile(join(homedir(), '.windsurf', 'toknt', 'toknt.json'), 'utf-8');
        return true;
      } catch {
        await readFile(join(homedir(), '.codeium', 'windsurf', 'toknt', 'toknt.json'), 'utf-8');
        return true;
      }
    }
    await readFile(join(getHookDir(agent), 'toknt.json'), 'utf-8');
    if (agent === 'cursor') {
      const hooks = await readFile(join(homedir(), '.cursor', 'hooks.json'), 'utf-8');
      return hooks.includes('toknt-') || hooks.includes('toknt/hooks');
    }
    return true;
  } catch {
    return false;
  }
}
