#!/usr/bin/env node

import { Command } from 'commander';
import { installCommand, installAgentCommand } from './commands/install.js';
import { uninstallCommand } from './commands/uninstall.js';
import { statusCommand } from './commands/status.js';
import { statsCommand } from './commands/stats.js';
import { explainCommand } from './commands/explain.js';
import { benchmarkCommand } from './commands/benchmark.js';
import { cacheCommand, cacheClearCommand } from './commands/cache.js';
import { doctorCommand } from './commands/doctor.js';
import { recallCommand } from './commands/recall.js';
import { registerConfigCommands } from './commands/config.js';
import { watchCommand } from './commands/watch.js';
import { mcpCommand, mcpInstallCommand } from './commands/mcp.js';
import { proxyCommand, wrapCommand } from './commands/proxy.js';
import { indexCommand } from './commands/index-graph.js';
import { dashboardCommand } from './commands/dashboard.js';
import { auditCommand } from './commands/audit-bloat.js';
import { verifyCommand } from './commands/verify.js';
import { loopCommand } from './commands/loop.js';
import { replayCommand } from './commands/replay.js';
import { tuiCommand } from './commands/tui.js';

const program = new Command();

program
  .name('toknt')
  .description('Tokn\'t — Cut the token waste. Keep the intelligence.')
  .version('1.0.0');

program
  .command('install [agent]')
  .description('Install Tokn\'t integrations (claude, cursor, codex, windsurf, antigravity, or all)')
  .action(async (agent?: string) => {
    if (agent) {
      await installAgentCommand(agent);
    } else {
      await installCommand();
    }
  });

program.command('uninstall').description('Remove Tokn\'t integrations').action(uninstallCommand);
program.command('status').description('Show Tokn\'t status').action(statusCommand);
program
  .command('stats')
  .description('Show token savings statistics')
  .option('--json', 'Output JSON')
  .option('--reset', 'Reset accumulated statistics')
  .option('--watch', 'Live-updating savings view')
  .action((options: { json?: boolean; reset?: boolean; watch?: boolean }) => statsCommand(options));
program.command('explain').description('Explain how Tokn\'t works').action(explainCommand);
program
  .command('benchmark')
  .description('Run benchmark comparison')
  .option('--agent <agent>', 'Agent to benchmark (claude, cursor, codex)', 'cursor')
  .option('--task <task>', 'Specific task ID')
  .option('--mode <mode>', 'Optimization mode (safe, balanced, aggressive)', 'balanced')
  .option('--export <file>', 'Export results to JSON')
  .action(benchmarkCommand);
const cacheCmd = program.command('cache').description('Cache commands');
cacheCmd.command('clear').description('Clear the local cache').action(cacheClearCommand);
cacheCmd.command('status', { isDefault: true }).description('Show cache information').action(cacheCommand);
program.command('doctor').description('Diagnose Tokn\'t installation').action(doctorCommand);
program
  .command('recall <uri>')
  .description('Recall compressed content by URI (toknt://type/id)')
  .option('--json', 'Output JSON')
  .action((uri: string, options: { json?: boolean }) => recallCommand(uri, options));

registerConfigCommands(program);

program
  .command('watch [path]')
  .description('Watch files and invalidate duplicate cache on changes')
  .action(async (path?: string) => {
    await watchCommand(path);
  });

const mcpCmd = program
  .command('mcp')
  .description('Tokn\'t MCP server commands');

mcpCmd
  .command('start', { isDefault: true })
  .description('Start MCP server (stdio)')
  .action(async () => {
    await mcpCommand();
  });

mcpCmd
  .command('install')
  .description('Write Cursor MCP config for Tokn\'t')
  .option('--global', 'Install to ~/.cursor/mcp.json instead of project .cursor/')
  .action(async (options: { global?: boolean }) => {
    await mcpInstallCommand(options);
  });

program
  .command('proxy')
  .description('Start local Anthropic & OpenAI HTTP proxy for real-time token compression')
  .option('-p, --port <port>', 'Port to listen on', '8787')
  .option('-m, --mode <mode>', 'Optimization mode (safe, balanced, aggressive)')
  .option('--anthropic-target <url>', 'Upstream Anthropic API base URL')
  .option('--openai-target <url>', 'Upstream OpenAI API base URL')
  .action(proxyCommand);

program
  .command('wrap <cmd...>')
  .description('Run an AI agent (claude, codex, aider) through an ephemeral Tokn\'t proxy and print verified savings')
  .option('-m, --mode <mode>', 'Optimization mode (safe, balanced, aggressive)')
  .action((cmd: string[], options: { mode?: string }) => wrapCommand(cmd, options));

program
  .command('index [path]')
  .description('Build or query the local AST-lite codebase knowledge graph')
  .option('-q, --query <query>', 'Query symbols, files, or dependencies')
  .action((path: string | undefined, options: { query?: string }) => indexCommand(path, options));

program
  .command('dashboard')
  .description('Launch the live local Observatory dashboard backed by ~/.toknt telemetry')
  .option('-p, --port <port>', 'Port to listen on', '4173')
  .action(dashboardCommand);

program
  .command('audit [path]')
  .description('Audit codebase for orphan files, tiny wrappers, and oversized files')
  .option('--json', 'Output JSON')
  .action((path: string | undefined, options: { json?: boolean }) => auditCommand(path, options));

program
  .command('verify')
  .description('Run a live local end-to-end verification of proxy, compression, and cache')
  .action(verifyCommand);

program
  .command('loop <objective>')
  .description('Iterate an LLM/agent task through Tokn\'t proxy until verification passes')
  .option('-a, --agent <cmd>', 'Agent command prefix (default: "claude -p")', 'claude -p')
  .option('-v, --verify <cmd>', 'Verification command that must exit 0 to finish (e.g. "npm test")')
  .option('-n, --max-iterations <n>', 'Maximum iterations', '10')
  .option('-m, --mode <mode>', 'Optimization mode (safe, balanced, aggressive)', 'balanced')
  .option('-b, --budget <tokens>', 'Optional token budget cap')
  .action((objective: string, options) => loopCommand(objective, options));

program
  .command('replay')
  .description('Inspect recorded per-session compression decisions')
  .option('-s, --session <id>', 'Session ID to replay')
  .option('-l, --last', 'Replay the most recent session')
  .option('--json', 'Output JSON')
  .action((options: { session?: string; last?: boolean; json?: boolean }) => replayCommand(options));

program
  .command('tui')
  .description('Launch interactive terminal UI dashboard for live Tokn\'t stats')
  .option('--once', 'Render one frame and exit')
  .action((options: { once?: boolean }) => tuiCommand(options));

program.parse();
