import { mkdirSync, openSync, closeSync, writeSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import process from 'node:process';

const log = '.tmp/verify.log';
mkdirSync('.tmp', { recursive: true });
const fd = openSync(log, 'w');
const npm = process.env.npm_execpath;
const checks = [
  ['migrations', 'scripts/verify-d1-migrations.mjs'],
  ['lint', npm, 'run', 'lint'],
  ['typecheck', npm, 'run', 'typecheck'],
  ['vitest', npm, 'run', 'test', '--', '--maxWorkers=1'],
  ['build', npm, 'run', 'build'],
];

try {
  for (const [name, ...args] of checks) {
    writeSync(fd, '\n=== ' + name + ' ===\n');
    const result = spawnSync(process.execPath, args, {
      stdio: ['ignore', fd, fd],
      windowsHide: true,
    });
    if (result.error) writeSync(fd, result.error.stack + '\n');
    const failed = result.status !== 0;
    if (failed) process.exitCode = 1;
    const summary = (failed ? 'FAIL ' : 'PASS ') + name;
    writeSync(fd, '\n' + summary + '\n');
    process.stdout.write(summary + '\n');
  }
} finally {
  closeSync(fd);
  process.stdout.write('Full log: ' + log + '\n');
}
