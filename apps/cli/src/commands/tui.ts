import chalk from 'chalk';
import { StatsStore } from '@toknt/cache';
import { formatTokenCount } from '@toknt/tokenizer';
import { getCache } from '../utils.js';

export interface TuiOptions {
  intervalMs?: number;
  once?: boolean;
}

export async function renderTuiSnapshot(): Promise<string> {
  const cache = getCache();
  const [config, cacheStats, stats, recent] = await Promise.all([
    cache.getConfig(),
    cache.getStats(),
    new StatsStore(cache.getBaseDir()).load(),
    new StatsStore(cache.getBaseDir()).recentActivity(8),
  ]);

  const lines: string[] = [];
  lines.push(chalk.bold.green('╔══════════════════════════════════════════════════════════════════╗'));
  lines.push(chalk.bold.green('║  TOKN\'T TUI  —  Local-First Token Optimization Monitor           ║'));
  lines.push(chalk.bold.green('╚══════════════════════════════════════════════════════════════════╝'));
  lines.push('');
  lines.push(
    `${chalk.bold('Mode:')} ${chalk.cyan(config.mode)}    ${chalk.bold('Cache:')} ${cacheStats.entries} entries (${(cacheStats.sizeBytes / 1024).toFixed(1)} KB)    ${chalk.bold('Dir:')} ${cache.getBaseDir()}`
  );
  lines.push('');
  lines.push(chalk.bold('── Savings & Activity ─────────────────────────────────────────────'));
  lines.push(
    `  Tokens saved:     ${chalk.green.bold(formatTokenCount(stats.savedTokens))} (${stats.reductionPercent.toFixed(1)}%)`
  );
  lines.push(`  Compressed:       ${stats.compressedOutputs.toLocaleString()} outputs`);
  lines.push(`  Recalled:         ${stats.recalledOutputs.toLocaleString()} outputs`);
  lines.push(`  Tool calls seen:  ${stats.toolCallsTracked.toLocaleString()}`);
  lines.push(`  Tokens scanned:   ${formatTokenCount(stats.tokensScanned ?? 0)}`);
  lines.push('');
  lines.push(chalk.bold('── Recent Compressions ────────────────────────────────────────────'));
  if (recent.length === 0) {
    lines.push(chalk.dim('  No activity recorded yet. Run `toknt wrap -- claude` or `toknt proxy`.'));
  } else {
    for (const ev of recent) {
      const tag = ev.delivered ? chalk.green('[DELIVERED]') : chalk.yellow('[OBSERVED ]');
      const saved = formatTokenCount(ev.savedTokens);
      lines.push(
        `  ${tag} ${ev.tool.padEnd(18)} -${saved.padEnd(8)} ${chalk.dim(ev.strategy ?? '')}`
      );
    }
  }
  lines.push('');
  lines.push(chalk.dim(`Updated: ${new Date().toLocaleTimeString()}  |  [r] refresh  [q] quit`));

  return lines.join('\n');
}

export async function tuiCommand(options: TuiOptions = {}): Promise<void> {
  if (options.once) {
    const output = await renderTuiSnapshot();
    console.log(output);
    return;
  }

  if (!process.stdout.isTTY) {
    console.log('toknt tui requires an interactive TTY terminal. Use `toknt stats --watch` or `toknt stats --json` instead.');
    return;
  }

  const intervalMs = options.intervalMs ?? 2000;

  const draw = async () => {
    const output = await renderTuiSnapshot();
    process.stdout.write(`\x1b[H\x1b[2J${output}\n`);
  };

  await draw();
  const timer = setInterval(() => {
    void draw();
  }, intervalMs);

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
  }

  await new Promise<void>((resolve) => {
    const cleanup = () => {
      clearInterval(timer);
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(false);
        process.stdin.pause();
      }
      process.stdout.write('\n');
      resolve();
    };

    process.stdin.on('data', (key: string) => {
      if (key === 'q' || key === 'Q' || key === '\u0003') {
        cleanup();
      } else if (key === 'r' || key === 'R') {
        void draw();
      }
    });

    process.on('SIGINT', cleanup);
    process.on('SIGTERM', cleanup);
  });
}
