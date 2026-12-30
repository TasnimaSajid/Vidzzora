// Shared helpers for setup.mjs and start.mjs. Plain Node, no packages needed.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const WIN = process.platform === 'win32';
export const BACKEND = join(ROOT, 'backend');
export const FRONTEND = join(ROOT, 'frontend');
export const ENGINE = join(ROOT, 'engine');
export const VENV_BIN = join(ENGINE, '.venv', WIN ? 'Scripts' : 'bin');
export const VENV_PY = join(VENV_BIN, WIN ? 'python.exe' : 'python');
export const VF = join(VENV_BIN, WIN ? 'vf.exe' : 'vf');

export const say = (msg) => console.log(`\n== ${msg}`);
export const note = (msg) => console.log(`   ${msg}`);

/** Runs a command and waits. Returns true when it exits with 0. */
export function run(cmd, args, cwd = ROOT, { quiet = false } = {}) {
  // npm and npx are .cmd files on Windows, which need a shell to start.
  const res = spawnSync(cmd, args, { cwd, stdio: quiet ? 'ignore' : 'inherit', shell: WIN });
  return res.status === 0;
}

export function has(cmd, args = ['--version']) {
  return spawnSync(cmd, args, { stdio: 'ignore', shell: WIN }).status === 0;
}

/** Downloads the voice-cloning model once (engine/src/vidforge/clone_model.py). Everything else works without it. */
export function installCloneModel() {
  return run(VENV_PY, ['src/vidforge/clone_model.py', 'models/pocket-tts'], ENGINE);
}

const LOCK_STAMP = '.vidzzora-lock';
const lockHash = (dir) => createHash('sha256').update(readFileSync(join(dir, 'package-lock.json'))).digest('hex');

/** Installs packages when package-lock.json changed since the last time, so security updates arrive with the code. */
export function updatePackages(dir) {
  const stamp = join(dir, 'node_modules', LOCK_STAMP);
  if (existsSync(stamp) && readFileSync(stamp, 'utf8') === lockHash(dir)) return true;
  if (!run('npm', ['install', '--no-fund', '--no-audit'], dir)) return false;
  writeFileSync(stamp, lockHash(dir));
  return true;
}

const BUILT = join(BACKEND, 'dist', '.built');

/** Builds the backend. The stamp is written only when the build finished, so a build that was cut off is made again. */
export function buildBackend() {
  const started = Date.now();
  if (!run('npm', ['run', 'build'], BACKEND)) return false;
  writeFileSync(BUILT, String(started));
  return true;
}

/** True when a backend source file changed after the last finished build. */
export function backendIsStale() {
  if (!existsSync(BUILT)) return true;
  const built = Number(readFileSync(BUILT, 'utf8'));
  const src = join(BACKEND, 'src');
  return !built || readdirSync(src, { recursive: true }).some((f) => f.endsWith('.ts') && statSync(join(src, f)).mtimeMs > built);
}

/** Reads KEY=value lines. Comments and blank lines are skipped. */
export function readEnv(file) {
  const out = {};
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

/** Sets keys in an env file, keeping every other line and comment as it is. */
export function writeEnv(file, values) {
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/) : [];
  const left = { ...values };
  const next = lines.map((line) => {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (m && m[1] in left) {
      const v = left[m[1]];
      delete left[m[1]];
      return `${m[1]}=${v}`;
    }
    return line;
  });
  for (const [k, v] of Object.entries(left)) next.push(`${k}=${v}`);
  writeFileSync(file, next.join('\n').replace(/\n*$/, '\n'));
}

/**
 * Starts a long-running process and prefixes each of its lines with a name.
 * Never throws: when Windows refuses to start the program (Smart App Control, antivirus,
 * a missing file) the reason is printed and the other parts still start.
 */
export function launch(name, cmd, args, cwd, env = {}) {
  const print = (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) if (line.trim()) console.log(`[${name}] ${line}`);
  };
  const failed = (err) => {
    console.log(`[${name}] COULD NOT START: ${err.message}`);
    if (WIN && /UNKNOWN|EPERM|EACCES/.test(String(err.code))) {
      console.log(`[${name}] Windows blocked this program. Turn Smart App Control off (Windows Security > App & browser control), or allow the Vidzzora folder in your antivirus, then run start again.`);
    }
  };
  let child;
  try {
    // .exe files start directly; npm and node go through the shell, quoted in case the path has spaces.
    const direct = cmd.toLowerCase().endsWith('.exe');
    child = WIN && !direct
      ? spawn([cmd, ...args].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' '), { cwd, env: { ...process.env, ...env }, shell: true })
      : spawn(cmd, args, { cwd, env: { ...process.env, ...env } });
  } catch (err) {
    failed(err);
    return null;
  }
  child.on('error', failed);
  child.stdout.on('data', print);
  child.stderr.on('data', print);
  child.on('exit', (code) => console.log(`[${name}] stopped${code ? ` (code ${code})` : ''}`));
  return child;
}

export async function waitFor(url, seconds) {
  for (let i = 0; i < seconds; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}
