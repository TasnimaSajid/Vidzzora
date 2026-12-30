// Runs the tests that need a whole app, on a throwaway database with stand-ins for every outside service:
//   node scripts/test-app.mjs security    one user attacking another, sign-in, emails, deletion
//   node scripts/test-app.mjs browser     real pages in a real browser: phone, tablet, desktop, slow internet, accessibility
// Your own database, videos and keys are not used, and Vidzzora can keep running.
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { BACKEND, FRONTEND, WIN, say, waitFor } from './common.mjs';
import { startTempDatabase } from './temp-database.mjs';

const which = process.argv[2];
if (!['security', 'browser'].includes(which)) {
  console.error('Say which tests: node scripts/test-app.mjs security   or   node scripts/test-app.mjs browser');
  process.exit(1);
}
const DB_PORT = which === 'security' ? 55441 : 55442;
const API_PORT = 3100;
const WEB_PORT = 5273;
const env = {
  ...process.env,
  DB_HOST: '127.0.0.1', DB_PORT: String(DB_PORT), DB_USER: 'vidzzora', DB_PASSWORD: 'vidzzora', DB_NAME: 'vidzzora',
  PORT: String(API_PORT), HOST: '127.0.0.1', CORS_ORIGIN: `http://localhost:${WEB_PORT}`,
  JWT_SECRET: 'test-only-secret-not-used-anywhere-else', TOKEN_ENCRYPTION_KEY: '0'.repeat(64),
  ENGINE_MODE: 'fake', SCRIPT_PROVIDER: 'fake', YOUTUBE_MODE: 'fake',
  // Set, though empty, so the values in backend/.env are not used: no letter goes out and no key is read.
  SMTP_HOST: '', ALERT_EMAIL: '', CONTACT_EMAIL: '', NODE_ENV: 'test',
};
const npm = (args, cwd, extra = {}) => {
  const res = spawnSync('npm', args, { cwd, env: { ...env, ...extra }, stdio: 'inherit', shell: WIN });
  if (res.status !== 0) throw new Error(`npm ${args.join(' ')} failed.`);
};
/** Started through node itself, so that stopping it stops the program and not only a shell around it. */
const start = (args, cwd, extra = {}) => spawn(process.execPath, args, { cwd, env: { ...env, ...extra }, stdio: ['ignore', 'ignore', 'inherit'] });

const running = [];
let db;
try {
  say('Starting a throwaway database');
  db = startTempDatabase(DB_PORT);
  npm(['run', 'migration:run', '--silent'], BACKEND, { NODE_ENV: '' });
  npm(['run', 'seed', '--silent'], BACKEND);
  if (which === 'security') npm(['run', 'test:e2e'], BACKEND);
  else {
    say('Building the app');
    const out = join('node_modules', '.cache', 'test-dist');
    const api = join('node_modules', '.cache', 'test-api');
    // Built beside the real one, so a running Vidzzora keeps its files.
    if (spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json', '--outDir', api], { cwd: BACKEND, stdio: 'inherit' }).status !== 0) throw new Error('The backend could not be built.');
    if (spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', out, '--emptyOutDir'], { cwd: FRONTEND, stdio: 'inherit', env: { ...env, NODE_ENV: 'production', VITE_API_URL: '/api', VITE_SITE_URL: `http://localhost:${WEB_PORT}` } }).status !== 0) throw new Error('The pages could not be built.');
    running.push(start([join(api, 'main.js')], BACKEND));
    running.push(start(['node_modules/vite/bin/vite.js', 'preview', '--port', String(WEB_PORT), '--strictPort', '--outDir', out], FRONTEND, { API_ADDRESS: `http://127.0.0.1:${API_PORT}` }));
    if (!(await waitFor(`http://localhost:${WEB_PORT}/api/health/ready`, 40))) throw new Error('The app did not start.');
    if (spawnSync(process.execPath, [join(import.meta.dirname, 'smoke.mjs'), `http://localhost:${WEB_PORT}`], { stdio: 'inherit' }).status !== 0) throw new Error('The smoke test failed.');
    npm(['run', 'test:browser', '--', ...process.argv.slice(3)], FRONTEND, { BASE_URL: `http://localhost:${WEB_PORT}` });
  }
  say('All of these tests passed.');
} catch (e) {
  console.error(`\nFAILED: ${e.message}\n`);
  process.exitCode = 1;
} finally {
  for (const p of running) p.kill();
  db?.stop();
}
