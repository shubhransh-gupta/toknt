import { describe, it, expect } from 'vitest';
import { resolve } from 'node:path';
import { runIterativeLoop } from './loop.js';

describe('runIterativeLoop', () => {
  it('iterates with compressed failure context until verification passes', async () => {
    const prompts: string[] = [];
    let verifyCalls = 0;

    const longFailure = Array.from({ length: 80 }, (_, i) =>
      i === 40 ? 'FAIL src/auth.test.ts > expected 200 got 401' : `ok test case ${i}`
    ).join('\n');

    const summary = await runIterativeLoop({
      objective: 'Fix auth test',
      agentCmd: 'echo',
      verifyCmd: 'npm test',
      maxIterations: 4,
      mode: 'balanced',
      rootDir: resolve(process.cwd()),
      runner: async (prompt, env) => {
        prompts.push(prompt);
        expect(env.ANTHROPIC_BASE_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
        expect(env.OPENAI_BASE_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
        return { exitCode: 0, output: 'done' };
      },
      verifier: async () => {
        verifyCalls += 1;
        if (verifyCalls < 3) {
          return { exitCode: 1, output: longFailure };
        }
        return { exitCode: 0, output: 'all passed' };
      },
    });

    expect(summary.fulfilled).toBe(true);
    expect(summary.iterations).toBe(3);
    expect(prompts).toHaveLength(3);
    expect(prompts[1]).toContain('Previous Verification Failure');
    expect(prompts[1]).toContain('FAIL src/auth.test.ts');
  });
});
