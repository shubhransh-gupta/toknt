import { AntigravityAdapter } from '@toknt/integration-antigravity';
import { ClaudeAdapter } from '@toknt/integration-claude';
import { CodexAdapter } from '@toknt/integration-codex';
import { CursorAdapter } from '@toknt/integration-cursor';
import { WindsurfAdapter } from '@toknt/integration-windsurf';
import { printBanner, getCache } from '../utils.js';

export async function uninstallCommand(): Promise<void> {
  printBanner();
  console.log('Removing Tokn\'t integrations...\n');

  const adapters = [
    { name: 'cursor', instance: new CursorAdapter() },
    { name: 'claude', instance: new ClaudeAdapter() },
    { name: 'codex', instance: new CodexAdapter() },
    { name: 'windsurf', instance: new WindsurfAdapter() },
    { name: 'antigravity', instance: new AntigravityAdapter() },
  ];

  for (const { name, instance } of adapters) {
    try {
      await instance.uninstall();
      console.log(`  ✓ Removed ${name} integration`);
    } catch {
      console.log(`  - ${name} integration not found`);
    }
  }

  const cache = getCache();
  await cache.saveConfig({ integrations: {} });

  console.log('\n✓ Tokn\'t uninstalled.');
  console.log('  Cache preserved at:', cache.getBaseDir());
  console.log('  Run `toknt cache clear` to remove cached data.\n');
}
