// Starts the engine, the backend and the frontend together: node scripts/start.mjs
// (or double-click start.bat on Windows). Ctrl+C stops all three.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { BACKEND, ENGINE, FRONTEND, ROOT, VENV_PY, WIN, backendIsStale, buildBackend, has, installCloneModel, launch, note, readEnv, say, updatePackages, waitFor } from './common.mjs';
import { backup, backupAge } from './database.mjs';

if (!existsSync(VENV_PY) || !existsSync(join(BACKEND, 'dist', 'main.js')) || !existsSync(join(FRONTEND, 'node_modules'))) {
  console.error(`Run setup first: ${WIN ? 'setup.bat' : 'node scripts/setup.mjs'}`);
  process.exit(1);
}
const env = readEnv(join(BACKEND, '.env'));
const port = env.PORT || '3000';
const children = [];
for (const dir of [BACKEND, FRONTEND]) {
  if (!updatePackages(dir)) note('Some packages could not be updated (no internet?). Going on with the ones already here.');
}
if (backendIsStale()) {
  say('The backend code changed. Building it (up to a minute)');
  if (!buildBackend()) note('The build reported errors (see above), so parts of the app may still be the old version.');
}
const DOCKER_ENGINE = (env.ENGINE_RUNNER || '').toLowerCase() === 'docker';
const stop = () => {
  if (DOCKER_ENGINE) spawn('docker', ['compose', '--profile', 'engine', 'stop', 'engine'], { cwd: ROOT, stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  for (const c of children.filter(Boolean)) {
    if (WIN) spawn('taskkill', ['/pid', String(c.pid), '/T', '/F']);
    else c.kill('SIGTERM');
  }
  setTimeout(() => process.exit(0), 500);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

if (!installCloneModel()) note('Copying your own voice will not work until this is downloaded. Everything else does.');
say('Starting the video engine');
if (DOCKER_ENGINE) {
  // For PCs where Windows blocks the engine's compiled Python parts (Smart App Control).
  // The first start builds the image, which takes a few minutes.
  if (!has('docker', ['info'])) {
    console.error('\n  Docker is not running. Open Docker Desktop, wait until it says "Engine running",\n  then run start again.\n');
    process.exit(1);
  }
  note('The first start builds the engine, which takes 5 to 10 minutes. Later starts take seconds.');
  children.push(launch('engine', 'docker', ['compose', '--profile', 'engine', 'up', '--build', 'engine'], ROOT));
} else {
  // Started through python.exe, not the vf.exe shortcut pip makes: that shortcut is unsigned,
  // and Windows Smart App Control refuses to run it.
  children.push(launch('engine', VENV_PY, ['-m', 'vidforge.cli', 'serve'], ENGINE, { PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' }));
}
// Before the backend starts, because it may update the tables.
if (backupAge() > 20) {
  const saved = backup();
  note(saved ? 'Saved today\'s copy of the database in the backups folder.' : 'Today\'s copy of the database could not be saved. Try: node scripts/backup.mjs');
}
say('Starting the backend');
children.push(launch('backend', 'node', ['dist/main.js'], BACKEND));
say('Starting the frontend');
children.push(launch('frontend', 'npm', ['run', 'dev'], FRONTEND));

const engineUrl = (env.VF_API_URL || 'http://127.0.0.1:8765/api/v1') + '/health';
const [engineUp, apiUp, webUp] = await Promise.all([
  waitFor(engineUrl, DOCKER_ENGINE ? 900 : 60),
  waitFor(`http://localhost:${port}/api/health`, 60),
  waitFor('http://localhost:5173', 60),
]);
console.log(`
  video engine  ${engineUp ? 'running' : 'NOT RUNNING (look for [engine] lines above)'}
  backend       ${apiUp ? 'running' : 'NOT RUNNING (look for [backend] lines above; is PostgreSQL started?)'}
  frontend      ${webUp ? 'running' : 'NOT RUNNING (look for [frontend] lines above)'}

  Open http://localhost:5173      Press Ctrl+C here to stop everything.
`);
if (webUp && apiUp && !process.env.VIDZZORA_NO_BROWSER) {
  const open = WIN ? ['cmd', ['/c', 'start', '', 'http://localhost:5173']] : process.platform === 'darwin' ? ['open', ['http://localhost:5173']] : ['xdg-open', ['http://localhost:5173']];
  spawn(open[0], open[1], { stdio: 'ignore', detached: true }).on('error', () => {});
}
