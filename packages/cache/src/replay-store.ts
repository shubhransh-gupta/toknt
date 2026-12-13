import { appendFile, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

export interface SessionReplayEntry {
  at: string;
  sessionId: string;
  itemId: string;
  type: string;
  toolName?: string;
  path?: string;
  optimized: boolean;
  strategy?: string;
  reason?: string;
  originalTokens: number;
  optimizedTokens: number;
  savedTokens: number;
  recallUri?: string;
}

export interface SessionReplaySummary {
  sessionId: string;
  filePath: string;
  updatedAt: string;
  sizeBytes: number;
}

export class SessionReplayStore {
  private sessionsDir: string;

  constructor(baseDir: string) {
    this.sessionsDir = join(baseDir, 'sessions');
  }

  getSessionPath(sessionId: string): string {
    const safeId = sessionId.replace(/[^a-zA-Z0-9._-]/g, '_');
    return join(this.sessionsDir, `${safeId}.jsonl`);
  }

  async append(entry: SessionReplayEntry): Promise<void> {
    await mkdir(this.sessionsDir, { recursive: true });
    const filePath = this.getSessionPath(entry.sessionId);
    await appendFile(filePath, `${JSON.stringify(entry)}\n`, 'utf-8');
  }

  async readSession(sessionId: string): Promise<SessionReplayEntry[]> {
    const filePath = this.getSessionPath(sessionId);
    try {
      const raw = await readFile(filePath, 'utf-8');
      return raw
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as SessionReplayEntry);
    } catch {
      return [];
    }
  }

  async listSessions(): Promise<SessionReplaySummary[]> {
    try {
      const names = await readdir(this.sessionsDir);
      const summaries: SessionReplaySummary[] = [];
      for (const name of names) {
        if (!name.endsWith('.jsonl')) continue;
        const filePath = join(this.sessionsDir, name);
        const info = await stat(filePath);
        summaries.push({
          sessionId: name.replace(/\.jsonl$/, ''),
          filePath,
          updatedAt: info.mtime.toISOString(),
          sizeBytes: info.size,
        });
      }
      summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return summaries;
    } catch {
      return [];
    }
  }

  async readLastSession(): Promise<{ sessionId: string; entries: SessionReplayEntry[] } | null> {
    const list = await this.listSessions();
    if (list.length === 0) return null;
    const latest = list[0];
    const entries = await this.readSession(latest.sessionId);
    return { sessionId: latest.sessionId, entries };
  }
}
