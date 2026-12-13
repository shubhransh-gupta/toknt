import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { LocalCache } from '@toknt/cache';
import { TokntEngine, type OptimizationMode } from '@toknt/core';
import {
  buildCodebaseGraph,
  getGraphOverview,
  MINIMAL_DECISION_LADDER_RULE,
} from '@toknt/optimizer';
import { startTokntProxy } from '@toknt/proxy';

export interface LoopCommandOptions {
  agent?: string;
  verify?: string;
  maxIterations?: string;
  mode?: string;
  budget?: string;
}

export interface LoopIterationResult {
  iteration: number;
  agentExitCode: number;
  verified: boolean;
  verifyOutput: string;
}

export interface LoopSummary {
  fulfilled: boolean;
  iterations: number;
  savedTokens: number;
  originalTokens: number;
  optimizedTokens: number;
}

async function runShellCommand(
  command: string,
  env: NodeJS.ProcessEnv
): Promise<{ exitCode: number; output: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn('/bin/sh', ['-c', command], {
      stdio: ['inherit', 'pipe', 'pipe'],
      env,
    });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => {
      process.stdout.write(c);
      chunks.push(c);
    });
    child.stderr.on('data', (c: Buffer) => {
      process.stderr.write(c);
      chunks.push(c);
    });
    child.on('close', (code) => {
      resolvePromise({
        exitCode: code ?? 1,
        output: Buffer.concat(chunks).toString('utf-8'),
      });
    });
    child.on('error', (err) => {
      resolvePromise({ exitCode: 1, output: err.message });
    });
  });
}

export function buildIterationPrompt(params: {
  objective: string;
  iteration: number;
  maxIterations: number;
  graphOverview: string;
  previousFailure?: string;
}): string {
  const parts = [
    MINIMAL_DECISION_LADDER_RULE.trim(),
    '',
    `## Objective (Iteration ${params.iteration}/${params.maxIterations})`,
    params.objective,
    '',
    '## Codebase Map',
    params.graphOverview,
  ];

  if (params.previousFailure) {
    parts.push('', '## Previous Verification Failure (Compressed by Tokn\'t)', params.previousFailure);
  }

  parts.push(
    '',
    'Complete the objective using minimal token & code footprint. When finished, output <TOKNT_DONE>.'
  );

  return parts.join('\n');
}

export async function runIterativeLoop(params: {
  objective: string;
  agentCmd: string;
  verifyCmd?: string;
  maxIterations: number;
  mode: OptimizationMode;
  budgetTokens?: number;
  rootDir: string;
  runner?: (prompt: string, env: NodeJS.ProcessEnv, iteration: number) => Promise<{ exitCode: number; output: string }>;
  verifier?: (env: NodeJS.ProcessEnv, iteration: number) => Promise<{ exitCode: number; output: string }>;
}): Promise<LoopSummary> {
  const cache = new LocalCache();
  const engine = new TokntEngine({ cache, mode: params.mode });
  const graph = await buildCodebaseGraph(params.rootDir);
  const graphOverview = getGraphOverview(graph);
  const proxy = await startTokntProxy({ port: 0, mode: params.mode });

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ANTHROPIC_BASE_URL: proxy.url,
    OPENAI_BASE_URL: `${proxy.url}/v1`,
    TOKNT_PROXY_URL: proxy.url,
  };

  let previousFailure: string | undefined;
  let fulfilled = false;
  let iterationsRun = 0;

  try {
    for (let i = 1; i <= params.maxIterations; i++) {
      iterationsRun = i;
      const prompt = buildIterationPrompt({
        objective: params.objective,
        iteration: i,
        maxIterations: params.maxIterations,
        graphOverview,
        previousFailure,
      });

      const execAgent =
        params.runner ??
        ((p, e) => runShellCommand(`${params.agentCmd} ${JSON.stringify(p)}`, e));

      const agentRes = await execAgent(prompt, env, i);

      if (params.verifyCmd) {
        const execVerify =
          params.verifier ?? ((e) => runShellCommand(params.verifyCmd!, e));
        const verifyRes = await execVerify(env, i);
        if (verifyRes.exitCode === 0) {
          fulfilled = true;
          break;
        }
        const compressed = await engine.processContextItem({
          id: `loop-verify-${i}`,
          type: 'terminal_output',
          content: verifyRes.output || `Verification exited with code ${verifyRes.exitCode}`,
          toolName: 'verify',
        });
        previousFailure = compressed.content;
      } else if (agentRes.exitCode === 0 && agentRes.output.includes('<TOKNT_DONE>')) {
        fulfilled = true;
        break;
      } else if (agentRes.exitCode !== 0) {
        const compressed = await engine.processContextItem({
          id: `loop-agent-${i}`,
          type: 'terminal_output',
          content: agentRes.output || `Agent exited with code ${agentRes.exitCode}`,
          toolName: 'agent',
        });
        previousFailure = compressed.content;
      } else {
        fulfilled = true;
        break;
      }

      const totals = proxy.getSessionTotals();
      if (params.budgetTokens && totals.optimizedTokens >= params.budgetTokens) {
        break;
      }
    }

    const totals = proxy.getSessionTotals();
    return {
      fulfilled,
      iterations: iterationsRun,
      savedTokens: totals.savedTokens,
      originalTokens: totals.originalTokens,
      optimizedTokens: totals.optimizedTokens,
    };
  } finally {
    await proxy.close();
  }
}

export async function loopCommand(
  objective: string,
  options: LoopCommandOptions
): Promise<void> {
  const maxIterations = options.maxIterations ? parseInt(options.maxIterations, 10) : 10;
  const mode = (options.mode as OptimizationMode | undefined) ?? 'balanced';
  const budgetTokens = options.budget ? parseInt(options.budget, 10) : undefined;
  const agentCmd = options.agent ?? 'claude -p';

  console.log(`\nTokn't Iterative Loop starting (max=${maxIterations}, mode=${mode})\n`);
  const summary = await runIterativeLoop({
    objective,
    agentCmd,
    verifyCmd: options.verify,
    maxIterations,
    mode,
    budgetTokens,
    rootDir: resolve(process.cwd()),
  });

  const pct =
    summary.originalTokens > 0
      ? Math.round((summary.savedTokens / summary.originalTokens) * 1000) / 10
      : 0;

  console.log('\n── Tokn\'t Loop Summary ──────────────────────────────');
  console.log(`  Status:        ${summary.fulfilled ? 'FULFILLED ✓' : 'MAX ITERATIONS / BUDGET REACHED'}`);
  console.log(`  Iterations:    ${summary.iterations}`);
  console.log(`  Tokens saved:  ${summary.savedTokens.toLocaleString()} (${pct}%)`);
  console.log('─────────────────────────────────────────────────────\n');

  if (!summary.fulfilled) {
    process.exit(1);
  }
}
