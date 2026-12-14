import { access, chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { BaseAdapter, OptimizingAdapterWrapper, type AgentInfo, type ToolOutput } from '@toknt/adapters';

const require = createRequire(import.meta.url);

const TOKNT_HOOK_MARKERS = [
  'toknt-pre-tool-use.mjs',
  'toknt-post-tool-use.mjs',
  'toknt-shell-wrap.mjs',
  'toknt-session-start.mjs',
];

export interface ClaudeAdapterOptions {
  claudeDir?: string;
  claudeJsonPath?: string;
  adaptersEntry?: string;
  mcpEntry?: string;
}

export class ClaudeAdapter extends BaseAdapter {
  readonly name = 'claude';
  private wrapper: OptimizingAdapterWrapper;
  private claudeDir: string;
  private claudeJsonPath: string;
  private adaptersEntryOverride?: string;
  private mcpEntryOverride?: string;

  constructor(options: ClaudeAdapterOptions = {}) {
    super();
    this.wrapper = new OptimizingAdapterWrapper();
    this.claudeDir = options.claudeDir ?? join(homedir(), '.claude');
    this.claudeJsonPath = options.claudeJsonPath ?? join(homedir(), '.claude.json');
    this.adaptersEntryOverride = options.adaptersEntry;
    this.mcpEntryOverride = options.mcpEntry;
  }

  async detect(): Promise<AgentInfo> {
    let installed = false;
    try {
      await access(this.claudeDir);
      installed = true;
    } catch {
      // not installed
    }
    return { name: 'Claude Code', installed, configPath: this.claudeDir };
  }

  private resolveAdaptersEntry(): string {
    if (this.adaptersEntryOverride) return this.adaptersEntryOverride;
    return require.resolve('@toknt/adapters');
  }

  private resolveMcpEntry(): string | null {
    if (this.mcpEntryOverride) return this.mcpEntryOverride;
    try {
      return require.resolve('@toknt/mcp-server');
    } catch {
      return null;
    }
  }

  async install(): Promise<void> {
    const hooksDir = join(this.claudeDir, 'hooks');
    const tokntMetaDir = join(this.claudeDir, 'toknt');
    await mkdir(hooksDir, { recursive: true });
    await mkdir(tokntMetaDir, { recursive: true });

    const adaptersUrl = pathToFileURL(this.resolveAdaptersEntry()).href;
    const prePath = join(hooksDir, 'toknt-pre-tool-use.mjs');
    const postPath = join(hooksDir, 'toknt-post-tool-use.mjs');
    const wrapPath = join(hooksDir, 'toknt-shell-wrap.mjs');
    const sessionStartPath = join(hooksDir, 'toknt-session-start.mjs');

    await writeFile(prePath, buildPreToolUseHook(wrapPath), 'utf-8');
    await writeFile(postPath, buildPostToolUseHook(adaptersUrl), 'utf-8');
    await writeFile(wrapPath, buildShellWrapHook(adaptersUrl), 'utf-8');
    await writeFile(sessionStartPath, buildSessionStartHook(), 'utf-8');
    await chmod(prePath, 0o755);
    await chmod(postPath, 0o755);
    await chmod(wrapPath, 0o755);
    await chmod(sessionStartPath, 0o755);

    const settingsPath = join(this.claudeDir, 'settings.json');
    const settings = await readJsonObject(settingsPath);
    const mergedSettings = mergeClaudeSettings(settings, { prePath, postPath, sessionStartPath });
    await writeFile(settingsPath, `${JSON.stringify(mergedSettings, null, 2)}\n`, 'utf-8');

    const mcpEntry = this.resolveMcpEntry();
    if (mcpEntry) {
      const claudeJson = await readJsonObject(this.claudeJsonPath);
      const mcpServers =
        claudeJson.mcpServers && typeof claudeJson.mcpServers === 'object'
          ? { ...(claudeJson.mcpServers as Record<string, unknown>) }
          : {};
      mcpServers.toknt = {
        command: process.execPath,
        args: [mcpEntry],
      };
      await writeFile(
        this.claudeJsonPath,
        `${JSON.stringify({ ...claudeJson, mcpServers }, null, 2)}\n`,
        'utf-8'
      );
    }

    await writeFile(
      join(tokntMetaDir, 'toknt.json'),
      JSON.stringify(
        {
          version: '2.0.0',
          provider: 'toknt',
          hooks: { PreToolUse: prePath, PostToolUse: postPath },
          mcp: mcpEntry ?? undefined,
        },
        null,
        2
      ),
      'utf-8'
    );
  }

  async uninstall(): Promise<void> {
    const settingsPath = join(this.claudeDir, 'settings.json');
    try {
      const settings = await readJsonObject(settingsPath);
      const cleaned = stripTokntFromSettings(settings);
      await writeFile(settingsPath, `${JSON.stringify(cleaned, null, 2)}\n`, 'utf-8');
    } catch {
      // ignore
    }

    try {
      const claudeJson = await readJsonObject(this.claudeJsonPath);
      if (claudeJson.mcpServers && typeof claudeJson.mcpServers === 'object') {
        const mcpServers = { ...(claudeJson.mcpServers as Record<string, unknown>) };
        delete mcpServers.toknt;
        await writeFile(
          this.claudeJsonPath,
          `${JSON.stringify({ ...claudeJson, mcpServers }, null, 2)}\n`,
          'utf-8'
        );
      }
    } catch {
      // ignore
    }

    await rm(join(this.claudeDir, 'hooks', 'toknt-pre-tool-use.mjs'), { force: true });
    await rm(join(this.claudeDir, 'hooks', 'toknt-post-tool-use.mjs'), { force: true });
    await rm(join(this.claudeDir, 'hooks', 'toknt-shell-wrap.mjs'), { force: true });
    await rm(join(this.claudeDir, 'hooks', 'toknt-session-start.mjs'), { force: true });
    await rm(join(this.claudeDir, 'toknt'), { recursive: true, force: true });
  }

  async interceptToolOutput(output: ToolOutput): Promise<ToolOutput> {
    return this.wrapper.processToolOutput(output);
  }
}

async function readJsonObject(path: string): Promise<Record<string, unknown>> {
  try {
    const raw = await readFile(path, 'utf-8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function isTokntHookEntry(entry: unknown): boolean {
  const serialized = JSON.stringify(entry ?? '');
  return TOKNT_HOOK_MARKERS.some((marker) => serialized.includes(marker));
}

export function mergeClaudeSettings(
  existing: Record<string, unknown>,
  paths: { prePath: string; postPath: string; sessionStartPath?: string }
): Record<string, unknown> {
  const stripped = stripTokntFromSettings(existing);
  const hooks =
    stripped.hooks && typeof stripped.hooks === 'object'
      ? { ...(stripped.hooks as Record<string, unknown>) }
      : {};

  const preList = Array.isArray(hooks.PreToolUse) ? [...hooks.PreToolUse] : [];
  preList.push({
    matcher: 'Bash',
    hooks: [{ type: 'command', command: `${process.execPath} ${JSON.stringify(paths.prePath)}` }],
  });

  const postList = Array.isArray(hooks.PostToolUse) ? [...hooks.PostToolUse] : [];
  postList.push({
    matcher: '.*',
    hooks: [{ type: 'command', command: `${process.execPath} ${JSON.stringify(paths.postPath)}` }],
  });

  if (paths.sessionStartPath) {
    const startList = Array.isArray(hooks.SessionStart) ? [...hooks.SessionStart] : [];
    startList.push({
      matcher: '.*',
      hooks: [{ type: 'command', command: `${process.execPath} ${JSON.stringify(paths.sessionStartPath)}` }],
    });
    hooks.SessionStart = startList;
  }

  hooks.PreToolUse = preList;
  hooks.PostToolUse = postList;

  return { ...stripped, hooks };
}

export function stripTokntFromSettings(existing: Record<string, unknown>): Record<string, unknown> {
  if (!existing.hooks || typeof existing.hooks !== 'object') return existing;
  const hooks = { ...(existing.hooks as Record<string, unknown>) };

  for (const key of ['PreToolUse', 'PostToolUse', 'SessionStart']) {
    if (Array.isArray(hooks[key])) {
      hooks[key] = (hooks[key] as unknown[]).filter((entry) => !isTokntHookEntry(entry));
    }
  }

  return { ...existing, hooks };
}

function buildPreToolUseHook(wrapScriptPath: string): string {
  return `#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';

const WRAP_SCRIPT = ${JSON.stringify(wrapScriptPath)};
const NODE_BIN = ${JSON.stringify(process.execPath)};

const WRAP_PATTERNS = [
  /\\b(?:npm|pnpm|yarn)\\s+(?:test|run\\s+(?:test|build|lint|typecheck))\\b/i,
  /\\b(?:npx|bunx)\\s+(?:vitest|jest|tsc|eslint)\\b/i,
  /\\b(?:pytest|python3?\\s+-m\\s+pytest|cargo\\s+(?:test|build|check)|go\\s+test|mvn\\s+test|(?:\\.\\/)?gradlew?\\s+test|ctest)\\b/i,
  /\\b(?:find|tree|rg|grep|git\\s+log|ls\\s+-[^\\s]*R)\\b/i,
];

function shouldWrap(command) {
  if (typeof command !== 'string' || !command.trim()) return false;
  if (command.includes('toknt-shell-wrap') || command.includes('\\n') || command.includes('<<')) return false;
  if (command.includes('$(') || command.includes('\`')) return false;
  const trimmed = command.trim();
  return WRAP_PATTERNS.some((re) => re.test(trimmed));
}

async function getMode() {
  try {
    const raw = await readFile(join(homedir(), '.toknt', 'config.json'), 'utf-8');
    return JSON.parse(raw).mode || 'balanced';
  } catch {
    return 'balanced';
  }
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let event = {};
  try { event = JSON.parse(raw || '{}'); } catch { process.stdout.write('{}'); return; }

  const toolName = event.tool_name || '';
  const input = event.tool_input && typeof event.tool_input === 'object' ? event.tool_input : {};
  const mode = await getMode();

  if (mode !== 'safe' && toolName === 'Bash' && shouldWrap(input.command)) {
    const wrapped = \`\${JSON.stringify(NODE_BIN)} \${JSON.stringify(WRAP_SCRIPT)} --cmd \${JSON.stringify(input.command)}\`;
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        updatedInput: { ...input, command: wrapped },
      },
    }));
    return;
  }

  process.stdout.write('{}');
}

main().catch(() => process.stdout.write('{}'));
`;
}

function buildPostToolUseHook(adaptersUrl: string): string {
  return `#!/usr/bin/env node
import { OptimizingAdapterWrapper } from ${JSON.stringify(adaptersUrl)};

const wrapper = new OptimizingAdapterWrapper();

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let event = {};
  try { event = JSON.parse(raw || '{}'); } catch { process.stdout.write('{}'); return; }

  const toolName = String(event.tool_name || 'unknown');
  const isMcp = toolName.startsWith('mcp__');
  const inputObj = event.tool_input && typeof event.tool_input === 'object' ? event.tool_input : {};
  const filePath = inputObj.file_path ?? inputObj.path ?? inputObj.target_file ?? undefined;
  const response = event.tool_response;
  const content = typeof response === 'string' ? response : response ? JSON.stringify(response) : '';

  if (
    content.includes('Full output stored locally.') ||
    content.includes('[UNCHANGED FILE]') ||
    content.startsWith('TEST RESULT') ||
    content.startsWith('[COMPRESSED ') ||
    content.startsWith('[TERMINAL OUTPUT') ||
    content.startsWith('PROJECT STRUCTURE')
  ) {
    process.stdout.write('{}');
    return;
  }

  if (!content) {
    await wrapper.trackToolCall(toolName);
    process.stdout.write('{}');
    return;
  }

  const optimized = await wrapper.processToolOutput(
    { toolName, content, path: typeof filePath === 'string' ? filePath : undefined },
    isMcp ? 'deliver' : 'observe'
  );

  if (isMcp && optimized.metadata?.toknt?.optimized) {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        updatedMCPToolOutput: optimized.content,
      },
    }));
    return;
  }

  process.stdout.write('{}');
}

main().catch(() => process.stdout.write('{}'));
`;
}

function buildShellWrapHook(adaptersUrl: string): string {
  return `#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { OptimizingAdapterWrapper } from ${JSON.stringify(adaptersUrl)};

function parseArgs(argv) {
  const idx = argv.indexOf('--cmd');
  return idx !== -1 && argv[idx + 1] ? argv[idx + 1] : '';
}

async function main() {
  const command = parseArgs(process.argv);
  if (!command) process.exit(1);

  const child = spawn('/bin/sh', ['-c', command], { stdio: ['inherit', 'pipe', 'pipe'] });
  const outChunks = [];
  const errChunks = [];
  child.stdout.on('data', (c) => outChunks.push(c));
  child.stderr.on('data', (c) => errChunks.push(c));

  const exitCode = await new Promise((resolve) => {
    child.on('close', (code) => resolve(code ?? 0));
  });

  const stdout = Buffer.concat(outChunks).toString('utf-8');
  const stderr = Buffer.concat(errChunks).toString('utf-8');
  const combined = [stdout, stderr].filter(Boolean).join('\\n');

  if (!combined) {
    try { await new OptimizingAdapterWrapper().trackToolCall('Bash'); } catch {}
    process.exit(exitCode);
  }

  try {
    const wrapper = new OptimizingAdapterWrapper();
    const optimized = await wrapper.processToolOutput(
      { toolName: 'Bash', content: combined },
      'deliver'
    );
    const out = optimized.metadata?.toknt?.optimized ? optimized.content : combined;
    process.stdout.write(out);
    if (!out.endsWith('\\n')) process.stdout.write('\\n');
  } catch {
    process.stdout.write(combined);
    if (!combined.endsWith('\\n')) process.stdout.write('\\n');
  }
  process.exit(exitCode);
}

main().catch((err) => {
  process.stderr.write(String(err) + '\\n');
  process.exit(1);
});
`;
}

function buildSessionStartHook(): string {
  const rule = [
    "Tokn't Minimalism & Context-Efficiency Rules:",
    '1. Reuse existing code: Check `toknt_map` first before grepping or creating new files/helpers.',
    '2. Standard library & native features first; avoid single-use wrapper classes or boilerplate.',
    '3. Minimum viable change: edit existing files and keep responses concise (omit filler prose).',
    '4. Never trim security, validation, error handling, or accessibility.',
    '5. Use `toknt_read` with line ranges for large files and `toknt_recall` only when full cached output is needed.',
  ].join('\\n');

  return `#!/usr/bin/env node
process.stdout.write(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'SessionStart',
    additionalContext: ${JSON.stringify(rule)},
  },
}));
`;
}

export { ClaudeAdapter as default };
