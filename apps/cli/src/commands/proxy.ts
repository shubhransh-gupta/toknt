import { spawn } from 'node:child_process';
import type { OptimizationMode } from '@toknt/core';
import { startTokntProxy } from '@toknt/proxy';

export interface ProxyCommandOptions {
  port?: string;
  mode?: string;
  anthropicTarget?: string;
  openaiTarget?: string;
}

export async function proxyCommand(options: ProxyCommandOptions): Promise<void> {
  const port = options.port ? parseInt(options.port, 10) : 8787;
  const mode = (options.mode as OptimizationMode | undefined) ?? undefined;

  const proxy = await startTokntProxy({
    port,
    mode,
    anthropicTarget: options.anthropicTarget,
    openaiTarget: options.openaiTarget,
    onRequestLogged: (ev) => {
      const pct =
        ev.originalTokens > 0
          ? Math.round((ev.savedTokens / ev.originalTokens) * 1000) / 10
          : 0;
      const upstream = ev.upstreamInputTokens !== undefined ? ` | upstream_in=${ev.upstreamInputTokens}` : '';
      console.log(
        `[${ev.at}] ${ev.provider} ${ev.path} | items=${ev.compressedItems} | saved=${ev.savedTokens} tok (${pct}%)${upstream} | ${ev.latencyMs}ms`
      );
    },
  });

  console.log(`\nTokn't HTTP Proxy listening on ${proxy.url}\n`);
  console.log('Point any AI coding agent at Tokn\'t:');
  console.log(`  export ANTHROPIC_BASE_URL=${proxy.url}`);
  console.log(`  export OPENAI_BASE_URL=${proxy.url}/v1\n`);
  console.log(`Live telemetry endpoint: ${proxy.url}/_toknt/stats`);
  console.log('Press Ctrl+C to stop.\n');

  await new Promise<void>((resolve) => {
    const stop = async () => {
      await proxy.close();
      resolve();
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  });
}

export async function wrapCommand(
  cmdArgs: string[],
  options: { mode?: string }
): Promise<void> {
  if (cmdArgs.length === 0) {
    console.error('Usage: toknt wrap [--mode balanced] -- <command> [args...]');
    process.exit(1);
  }

  const mode = (options.mode as OptimizationMode | undefined) ?? undefined;
  const proxy = await startTokntProxy({ port: 0, mode });

  console.log(`Tokn't proxy active at ${proxy.url} (wrapping: ${cmdArgs.join(' ')})\n`);

  const [cmd, ...args] = cmdArgs;
  const child = spawn(cmd, args, {
    stdio: 'inherit',
    env: {
      ...process.env,
      ANTHROPIC_BASE_URL: proxy.url,
      OPENAI_BASE_URL: `${proxy.url}/v1`,
      TOKNT_PROXY_URL: proxy.url,
    },
  });

  const exitCode = await new Promise<number>((resolve) => {
    child.on('close', (code) => resolve(code ?? 0));
    child.on('error', (err) => {
      console.error(`Failed to start "${cmd}": ${err.message}`);
      resolve(1);
    });
  });

  const totals = proxy.getSessionTotals();
  await proxy.close();

  const pct =
    totals.originalTokens > 0
      ? Math.round((totals.savedTokens / totals.originalTokens) * 1000) / 10
      : 0;

  console.log('\n── Tokn\'t Session Summary ───────────────────────────');
  console.log(`  Requests proxied:      ${totals.requests} (${totals.compressedRequests} compressed)`);
  console.log(`  Tool tokens scanned:   ${totals.originalTokens.toLocaleString()}`);
  console.log(`  Tokens sent:           ${totals.optimizedTokens.toLocaleString()}`);
  console.log(`  Tokens saved:          ${totals.savedTokens.toLocaleString()} (${pct}%)`);
  if (totals.upstreamInputTokens > 0) {
    console.log(`  Upstream input_tokens: ${totals.upstreamInputTokens.toLocaleString()}`);
    console.log(`  Upstream output_tokens:${totals.upstreamOutputTokens.toLocaleString()}`);
  }
  console.log('─────────────────────────────────────────────────────\n');

  process.exit(exitCode);
}
