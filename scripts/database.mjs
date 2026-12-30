// Finds PostgreSQL's own backup tools: installed on this computer, or inside the Docker database.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, mkdirSync, openSync, closeSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BACKEND, ROOT, WIN, readEnv } from './common.mjs';

export const BACKUPS = join(ROOT, 'backups');
const KEEP_DAYS = 14;

/** Every way to run `tool` here, best first. Each takes the tool's arguments and runs it on the app's database. */
function waysToRun(tool) {
  const env = readEnv(join(BACKEND, '.env'));
  const user = env.DB_USER || 'vidzzora';
  const name = env.DB_NAME || 'vidzzora';
  const where = ['-h', env.DB_HOST || 'localhost', '-p', env.DB_PORT || '5432', '-U', user, '-d', name];
  const local = [tool];
  if (WIN) {
    const base = join(process.env.ProgramFiles || 'C:\\Program Files', 'PostgreSQL');
    const versions = existsSync(base) ? readdirSync(base).sort((a, b) => Number(b) - Number(a)) : [];
    for (const v of versions) local.push(join(base, v, 'bin', `${tool}.exe`));
  }
  return [
    ...local.map((cmd) => (args, stdio) => spawnSync(cmd, [...where, ...args], { stdio, env: { ...process.env, PGPASSWORD: env.DB_PASSWORD || '' } })),
    (args, stdio) => spawnSync('docker', ['compose', 'exec', '-T', 'db', tool, '-U', user, '-d', name, ...args], { cwd: ROOT, stdio }),
  ];
}

/** Saves the whole database to backups/ and deletes copies older than two weeks. Returns the file, or null. */
export function backup(label = '') {
  mkdirSync(BACKUPS, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const file = join(BACKUPS, `vidzzora-${stamp}${label}.dump`);
  const part = `${file}.part`;
  for (const run of waysToRun('pg_dump')) {
    const out = openSync(part, 'w');
    const res = run(['-Fc', '--no-owner'], ['ignore', out, 'ignore']);
    closeSync(out);
    if (res.status === 0 && statSync(part).size > 0) {
      renameSync(part, file);
      const old = Date.now() - KEEP_DAYS * 86_400_000;
      for (const f of readdirSync(BACKUPS)) if (/^vidzzora-.*\.dump$/.test(f) && statSync(join(BACKUPS, f)).mtimeMs < old) rmSync(join(BACKUPS, f));
      return file;
    }
  }
  rmSync(part, { force: true });
  return null;
}

/** Hours since the newest backup. */
export function backupAge() {
  if (!existsSync(BACKUPS)) return Infinity;
  const times = readdirSync(BACKUPS).filter((f) => f.endsWith('.dump')).map((f) => statSync(join(BACKUPS, f)).mtimeMs);
  return times.length ? (Date.now() - Math.max(...times)) / 3_600_000 : Infinity;
}

/** Puts a backup back. All or nothing: when it fails, the database stays as it was. */
export function restore(file) {
  for (const run of waysToRun('pg_restore')) {
    const input = openSync(file, 'r');
    const res = run(['--clean', '--if-exists', '--no-owner', '--single-transaction'], [input, 'ignore', 'inherit']);
    closeSync(input);
    if (res.status === 0) return true;
  }
  return false;
}
