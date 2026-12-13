import { SessionReplayStore } from '@toknt/cache';
import { formatTokenCount } from '@toknt/tokenizer';
import { getCache } from '../utils.js';

export interface ReplayCommandOptions {
  session?: string;
  last?: boolean;
  json?: boolean;
}

export async function replayCommand(options: ReplayCommandOptions = {}): Promise<void> {
  const cache = getCache();
  const store = new SessionReplayStore(cache.getBaseDir());

  if (!options.session && !options.last) {
    const sessions = await store.listSessions();
    if (sessions.length === 0) {
      console.log('No session replay logs found yet under ~/.toknt/sessions/.');
      return;
    }
    if (options.json) {
      console.log(JSON.stringify(sessions, null, 2));
      return;
    }
    console.log("Tokn't Recorded Sessions:\n");
    for (const s of sessions.slice(0, 15)) {
      console.log(`  ${s.sessionId.padEnd(28)} ${(s.sizeBytes / 1024).toFixed(1)} KB   ${s.updatedAt}`);
    }
    console.log('\nInspect one with: toknt replay --last  or  toknt replay --session <id>\n');
    return;
  }

  let sessionId = options.session;
  let entries = sessionId ? await store.readSession(sessionId) : [];

  if (options.last || !sessionId) {
    const latest = await store.readLastSession();
    if (!latest) {
      console.log('No session replay logs found yet.');
      return;
    }
    sessionId = latest.sessionId;
    entries = latest.entries;
  }

  if (options.json) {
    console.log(JSON.stringify({ sessionId, entries }, null, 2));
    return;
  }

  console.log(`\nTokn't Session Replay: ${sessionId} (${entries.length} decisions)\n`);
  for (const e of entries) {
    const status = e.optimized ? 'COMPRESSED' : 'PASSTHROUGH';
    const label = e.toolName ?? e.type;
    const saved = e.savedTokens > 0 ? ` (-${formatTokenCount(e.savedTokens)})` : '';
    const strat = e.strategy ? ` [${e.strategy}]` : e.reason ? ` [${e.reason}]` : '';
    console.log(
      `  ${e.at.slice(11, 19)}  ${status.padEnd(11)}  ${label.padEnd(18)}  ${e.originalTokens} → ${e.optimizedTokens} tok${saved}${strat}`
    );
    if (e.recallUri) {
      console.log(`             recall: ${e.recallUri}`);
    }
  }
  console.log();
}
