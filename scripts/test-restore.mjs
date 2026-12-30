// Proves that a backup can be put back: node scripts/test-restore.mjs [backups/FILE.dump]
// It restores the file into a throwaway database and counts what is in it. Your real database is not touched.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { WIN, note, say } from './common.mjs';
import { BACKUPS } from './database.mjs';
import { startTempDatabase } from './temp-database.mjs';

const newest = () => {
  const files = existsSync(BACKUPS) ? readdirSync(BACKUPS).filter((f) => f.endsWith('.dump')).sort() : [];
  return files.length ? join(BACKUPS, files.at(-1)) : null;
};
const stop = (msg) => {
  console.error(`\nFAILED: ${msg}\n`);
  process.exitCode = 1;
};

const file = process.argv[2] ?? newest();
if (!file || !existsSync(file)) stop('There is no backup to test. Make one with: node scripts/backup.mjs');
else {
  say(`Testing ${file}`);
  let db;
  try {
    db = startTempDatabase(55439);
    const where = ['-h', '127.0.0.1', '-p', String(db.port), '-U', 'vidzzora', '-d', 'vidzzora'];
    const tool = (name, args) => spawnSync(join(db.bin, WIN ? `${name}.exe` : name), [...where, ...args], { encoding: 'utf8' });
    const put = tool('pg_restore', ['--no-owner', '--single-transaction', '--exit-on-error', file]);
    if (put.status !== 0) throw new Error(`The backup could not be put back. ${put.stderr.slice(0, 500)}`);
    const count = (table) => {
      const res = tool('psql', ['-Atc', `SELECT COUNT(*) FROM ${table}`]);
      if (res.status !== 0) throw new Error(`The table ${table} is missing from the backup.`);
      return Number(res.stdout.trim());
    };
    const found = Object.fromEntries(['users', 'video_projects', 'scenes', 'channels', 'schedules', 'publications', 'migrations'].map((t) => [t, count(t)]));
    for (const [table, n] of Object.entries(found)) note(`${table}: ${n}`);
    if (!found.users || !found.migrations) throw new Error('The backup came back, but it is empty.');
    say('The backup works: everything in it was put back into a test database.');
  } catch (e) {
    stop(e.message);
  } finally {
    db?.stop();
  }
}
