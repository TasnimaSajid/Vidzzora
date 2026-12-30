// Makes vidzzora-server.tgz: the code a server needs, without your keys, videos or installed packages.
//   node scripts/pack-for-server.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, note, say } from './common.mjs';

const FILE = 'vidzzora-server.tgz';
const LEAVE_OUT = ['node_modules', 'dist', '.env', '.env.local', '__pycache__', '*.egg-info', '.pytest_cache', '*.bak-*', '*.tsbuildinfo', 'engine/data', 'engine/models', 'frontend/snapshots', 'engine/.venv', 'deploy/backups'];
const PARTS = ['backend', 'frontend', 'engine', 'deploy', 'docs', '.dockerignore'].filter((p) => existsSync(join(ROOT, p)));

say('Packing Vidzzora for a server');
// Windows 10 and later have tar too.
const res = spawnSync('tar', ['-czf', FILE, ...LEAVE_OUT.map((x) => `--exclude=${x}`), ...PARTS], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
if (res.status !== 0) {
  console.error('\nSTOPPED: The file could not be made.\n');
  process.exit(1);
}
const list = spawnSync('tar', ['-tzf', FILE], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }).stdout.split(/\r?\n/);
if (list.some((f) => /(^|\/)\.env$/.test(f))) {
  console.error(`\nSTOPPED: ${FILE} contains a file with your keys. Do not send it anywhere, and delete it.\n`);
  process.exit(1);
}
note(`${FILE} is ready (${Math.round(statSync(join(ROOT, FILE)).size / 1e6)} MB). Your keys and videos are not in it.`);
