// A throwaway PostgreSQL server in the temp folder, on its own port. The app's real database is never touched.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WIN } from './common.mjs';

/** The folder with initdb, pg_ctl and pg_restore, newest version first, or null. */
export function postgresTools() {
  const exe = WIN ? 'initdb.exe' : 'initdb';
  const bases = WIN ? [join(process.env.ProgramFiles || 'C:\\Program Files', 'PostgreSQL')] : ['/usr/lib/postgresql', '/opt/homebrew/opt'];
  for (const base of bases) {
    if (!existsSync(base)) continue;
    const versions = readdirSync(base).sort((a, b) => Number(b.replace(/\D/g, '')) - Number(a.replace(/\D/g, '')));
    for (const v of versions) if (existsSync(join(base, v, 'bin', exe))) return join(base, v, 'bin');
  }
  return null;
}

/** Starts the server and makes an empty "vidzzora" database. Call stop() when done: it deletes everything. */
export function startTempDatabase(port) {
  const bin = postgresTools();
  if (!bin) throw new Error('PostgreSQL is not installed on this computer, so there is nothing to test with.');
  const dir = mkdtempSync(join(tmpdir(), 'vidzzora-db-'));
  const data = join(dir, 'data');
  const tool = (name, args) => {
    // stdio is ignored: on Windows the server would otherwise hold the pipe open and this would never return.
    const res = spawnSync(join(bin, WIN ? `${name}.exe` : name), args, { stdio: 'ignore' });
    if (res.status !== 0) throw new Error(`${name} did not work (code ${res.status}).`);
  };
  const stop = () => {
    spawnSync(join(bin, WIN ? 'pg_ctl.exe' : 'pg_ctl'), ['-D', data, '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore' });
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  try {
    // "trust" is safe here: the server listens on this computer only, holds test data and lives for a minute.
    tool('initdb', ['-D', data, '-U', 'vidzzora', '-A', 'trust', '-E', 'UTF8', '--no-sync']);
    tool('pg_ctl', ['-D', data, '-l', join(dir, 'log.txt'), '-w', '-o', `-p ${port} -c listen_addresses=127.0.0.1 -c fsync=off`, 'start']);
    tool('createdb', ['-h', '127.0.0.1', '-p', String(port), '-U', 'vidzzora', 'vidzzora']);
  } catch (e) {
    stop();
    throw e;
  }
  return { bin, port, stop };
}
