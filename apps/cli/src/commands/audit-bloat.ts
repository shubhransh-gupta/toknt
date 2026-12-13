import { resolve } from 'node:path';
import { auditCodebaseBloat, formatBloatAuditReport } from '@toknt/optimizer';

export async function auditCommand(
  targetPath?: string,
  options: { json?: boolean } = {}
): Promise<void> {
  const rootDir = resolve(targetPath ?? process.cwd());
  const report = await auditCodebaseBloat(rootDir);
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatBloatAuditReport(report));
  }
}
