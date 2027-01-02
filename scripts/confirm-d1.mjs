import process from "node:process";
import console from "node:console";
// Require an explicit, target-specific acknowledgement for non-local migration scripts.
const target = process.argv[2];
if (!['remote','preview'].includes(target) || process.env.HSR_MIGRATION_APPROVAL !== 'apply-' + target) {
  console.error('Blocked non-local D1 migration. Verify the account, target and backup before approving this invocation.');
  process.exitCode = 1;
}
