// Offline, current-tree guard for CI. Never print matched values or line contents.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const forbidden = /(?:^|\/)(?:\.tmp|\.wrangler)(?:\/|$)|(?:^|\/)(?:\.env|\.dev\.vars)(?!\.example$)(?:\.|$)|\.(?:cpuprofile|pem|p12|pfx|key)$/i;
const publicPrivate = /^public\/(?:.*\/)?(?:\.git(?:\/|$)|.*(?:~|\.(?:sql|db|sqlite3?|bak|orig|log|map|zip|tar|tgz|gz|7z)))$/i;
const signature = /-----BEGIN (?:RSA |OPENSSH |EC |DSA |ENCRYPTED )?PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,}|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]{20,}|sk_live_[a-zA-Z0-9]{20,})\b/;

export function violation(path, contents) {
  if (forbidden.test(path) || publicPrivate.test(path)) return 'private artifact';
  if (signature.test(contents)) return 'possible credential';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const paths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  for (const path of paths) {
    const regular = lstatSync(path).isFile();
    const issue = regular ? violation(path, readFileSync(path, 'latin1')) : path.startsWith('public/') && 'non-file public entry';
    if (issue) {
      process.stderr.write(issue + ' ' + JSON.stringify(path) + '\n');
      process.exitCode = 1;
    }
  }
}
