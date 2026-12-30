// One-time setup: node scripts/setup.mjs   (or double-click setup.bat on Windows)
// Safe to run again: it keeps your .env values and skips what is already done.
import { randomBytes } from 'node:crypto';
import { copyFileSync, createWriteStream, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { BACKEND, ENGINE, FRONTEND, ROOT, VENV_PY, WIN, buildBackend, has, installCloneModel, note, readEnv, run, say, writeEnv } from './common.mjs';

const KOKORO = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1';
const MODELS = [
  { file: 'kokoro-v1.0.onnx', bytes: 325_000_000 },
  { file: 'voices-v1.0.bin', bytes: 28_000_000 },
];
const fail = (msg) => {
  console.error(`\nSTOPPED: ${msg}\n`);
  process.exit(1);
};

// ---------- 1. what must already be installed ----------
say('Checking what is installed');
const major = Number(process.versions.node.split('.')[0]);
if (major < 20) fail(`Node.js 20 or newer is needed (this is ${process.versions.node}). Get it from https://nodejs.org`);
note(`Node.js ${process.versions.node}`);
const python = ['python', 'python3', 'py'].find((p) => has(p));
if (!python) fail('Python 3.11 or newer is needed. Get it from https://www.python.org/downloads/ and tick "Add python.exe to PATH".');
note(`Python found (${python})`);
if (has('ffmpeg', ['-version'])) note('FFmpeg found');
else {
  note('FFmpeg is MISSING. Videos cannot be made without it.');
  note(WIN ? 'Install it with:  winget install Gyan.FFmpeg   then open a new terminal and run setup again.' : 'Install it with your package manager, for example: sudo apt install ffmpeg');
}

// ---------- 2. settings files ----------
say('Writing settings (.env files)');
const backendEnv = join(BACKEND, '.env');
const engineEnv = join(ENGINE, '.env');
const frontendEnv = join(FRONTEND, '.env');
if (!existsSync(backendEnv)) copyFileSync(join(BACKEND, '.env.example'), backendEnv);
if (!existsSync(engineEnv)) copyFileSync(join(ENGINE, '.env.example'), engineEnv);
if (!existsSync(frontendEnv)) copyFileSync(join(FRONTEND, '.env.example'), frontendEnv);
const b = readEnv(backendEnv);
const e = readEnv(engineEnv);
const unset = (v) => !v || v.startsWith('change-me');
// One shared token lets the backend talk to the engine. Random secrets are made once and kept.
const vfToken = !unset(e.VF_API_TOKEN) ? e.VF_API_TOKEN : !unset(b.VF_API_TOKEN) ? b.VF_API_TOKEN : randomBytes(24).toString('hex');
writeEnv(backendEnv, {
  VF_API_TOKEN: vfToken,
  ...(unset(b.JWT_SECRET) ? { JWT_SECRET: randomBytes(32).toString('hex') } : {}),
  ...(unset(b.TOKEN_ENCRYPTION_KEY) ? { TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('hex') } : {}),
  ...(unset(b.DB_PASSWORD) ? { DB_PASSWORD: 'vidzzora' } : {}),
});
writeEnv(engineEnv, { VF_API_TOKEN: vfToken });
note('backend/.env, engine/.env and frontend/.env are ready (secrets were generated for you)');

// ---------- 3. packages ----------
say('Installing backend packages');
if (!run('npm', ['install', '--no-fund', '--no-audit'], BACKEND)) fail('npm install failed in backend/');
say('Installing frontend packages');
if (!run('npm', ['install', '--no-fund', '--no-audit'], FRONTEND)) fail('npm install failed in frontend/');

say('Installing the video engine (Python)');
if (!existsSync(VENV_PY) && !run(python, ['-m', 'venv', '.venv'], ENGINE)) fail('Could not create the Python environment in engine/.venv');
if (!run(VENV_PY, ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '-e', '.'], ENGINE)) fail('pip install failed in engine/');

// ---------- 4. the voice model ----------
say('Voice model (Kokoro, about 350 MB, downloaded once)');
const modelDir = join(ENGINE, 'models', 'kokoro');
mkdirSync(modelDir, { recursive: true });
for (const { file, bytes } of MODELS) {
  const target = join(modelDir, file);
  if (existsSync(target) && statSync(target).size > bytes * 0.95) {
    note(`${file} already here`);
    continue;
  }
  note(`downloading ${file} ...`);
  const res = await fetch(`${KOKORO}/${file}`).catch(() => null);
  if (!res?.ok || !res.body) fail(`Could not download ${file}. Check your internet and run setup again.`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(`${target}.part`));
  renameSync(`${target}.part`, target);
  note(`${file} saved`);
}

say('Voice-cloning model (Pocket TTS, about 95 MB, downloaded once)');
if (!installCloneModel()) note('Copying your own voice will not work until this is downloaded. The next start tries again.');

// ---------- 5. the database ----------
say('Database (PostgreSQL)');
const env = readEnv(backendEnv);
const { Client } = createRequire(join(BACKEND, 'package.json'))('pg');
const db = { host: env.DB_HOST || 'localhost', port: Number(env.DB_PORT || 5432) };
const tryConnect = async (user, password, database) => {
  const c = new Client({ ...db, user, password, database, connectionTimeoutMillis: 4000 });
  try {
    await c.connect();
    return c;
  } catch (err) {
    return err;
  }
};
let conn = await tryConnect(env.DB_USER, env.DB_PASSWORD, env.DB_NAME);
if (conn instanceof Error && conn.code === 'ECONNREFUSED' && has('docker', ['compose', 'version'])) {
  note('No database is running. Starting one with Docker ...');
  run('docker', ['compose', 'up', '-d'], ROOT);
  for (let i = 0; i < 30 && conn instanceof Error; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    conn = await tryConnect(env.DB_USER, env.DB_PASSWORD, env.DB_NAME);
  }
}
if (conn instanceof Error && conn.code === 'ECONNREFUSED') {
  fail('PostgreSQL is not running. Install PostgreSQL 16 from https://www.postgresql.org/download/ (or Docker Desktop), then run setup again.');
}
if (conn instanceof Error) {
  // The server is up but the app's own user or database does not exist yet.
  note(`PostgreSQL is running, but the "${env.DB_USER}" user or database is not there yet.`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const superPw = await rl.question('   Type the password of the "postgres" user (the one you chose when installing PostgreSQL): ');
  rl.close();
  const admin = await tryConnect('postgres', superPw, 'postgres');
  if (admin instanceof Error) fail(`Could not log in as postgres: ${admin.message}`);
  const ident = (s) => `"${String(s).replace(/"/g, '""')}"`;
  const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const roles = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [env.DB_USER]);
  if (!roles.rowCount) await admin.query(`CREATE USER ${ident(env.DB_USER)} WITH PASSWORD ${lit(env.DB_PASSWORD)}`);
  else await admin.query(`ALTER USER ${ident(env.DB_USER)} WITH PASSWORD ${lit(env.DB_PASSWORD)}`);
  const dbs = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [env.DB_NAME]);
  if (!dbs.rowCount) await admin.query(`CREATE DATABASE ${ident(env.DB_NAME)} OWNER ${ident(env.DB_USER)}`);
  await admin.end();
  conn = await tryConnect(env.DB_USER, env.DB_PASSWORD, env.DB_NAME);
  if (conn instanceof Error) fail(`The database was created but the app still cannot log in: ${conn.message}`);
  note('Created the database and its user');
}
const users = await conn.query("SELECT to_regclass('public.users') AS t");
const fresh = !users.rows[0].t || !(await conn.query('SELECT 1 FROM users LIMIT 1')).rowCount;
await conn.end();
note('Database connection works');

say('Creating tables');
if (!run('npm', ['run', 'migration:run'], BACKEND)) fail('The database tables could not be created.');
if (fresh) {
  say('Adding the starter accounts and style presets');
  if (!run('npm', ['run', 'seed'], BACKEND)) fail('The starter data could not be added.');
} else note('Starter data is already there');

say('Building the backend');
if (!buildBackend()) fail('The backend did not build.');

console.log(`
Setup finished.

Start everything with:   ${WIN ? 'start.bat' : 'node scripts/start.mjs'}
Then open:               http://localhost:5173
Log in with:             admin@vidzzora.local / Admin@12345

Still to do by you, once:
  - YouTube uploads need your own Google keys in backend/.env
  - Optional, for better scripts: a free GEMINI_API_KEY in backend/.env
`);
