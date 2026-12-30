// Runs the public site on this PC, reached through a Cloudflare Tunnel. On Windows: go-online.bat and go-offline.bat
//   node scripts/online.mjs            put the site online, or update it with your latest changes
//   node scripts/online.mjs stop       take it offline; accounts and videos stay
//   node scripts/online.mjs admin      choose a new admin password, or another admin email
//   node scripts/online.mjs mail       a new Gmail app password, tried at Gmail before it is saved
//   node scripts/online.mjs logs       the last messages, when something is wrong
//   node scripts/online.mjs settings   answer the questions again; Enter keeps the old answer
// The site has its own database and videos in Docker, apart from the ones start.bat uses, so both can run.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { BACKEND, ENGINE, ROOT, note, readEnv, say } from './common.mjs';

const DEPLOY = join(ROOT, 'deploy');
const SETTINGS = join(DEPLOY, '.env');
// A name of its own. Without it Docker would take start.bat's database and engine for this site's.
const NAME = 'vidzzora-online';

const stop = (why) => {
  console.error(`\nSTOPPED: ${why}\n`);
  process.exit(1);
};
const compose = (args, options = {}) =>
  spawnSync('docker', ['compose', '-p', NAME, '-f', 'docker-compose.yml', '-f', 'docker-compose.pc.yml', ...args], { cwd: DEPLOY, stdio: 'inherit', ...options });
const must = (args, why, options) => {
  if (compose(args, options).status !== 0) stop(why);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Asks one question. A secret one shows nothing while it is typed or pasted. */
function question(text, { secret = false } = {}) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const write = rl._writeToOutput.bind(rl);
    if (secret) rl._writeToOutput = (s) => (s.includes(text) ? write(text) : undefined);
    rl.on('SIGINT', () => process.exit(1));
    rl.question(text, (answer) => {
      rl.close();
      if (secret) console.log();
      resolve(answer.trim());
    });
  });
}

const unquote = (v) => v.replace(/^'(.*)'$/, '$1');
const load = () => Object.fromEntries(Object.entries(readEnv(SETTINGS)).map(([k, v]) => [k, unquote(v)]));
// Single quotes: a $ or # in a password stays as it is.
const save = (values) => writeFileSync(SETTINGS, `${Object.entries(values).map(([k, v]) => `${k}='${v}'`).join('\n')}\n`, { mode: 0o600 });

const email = (v) => (/^[^\s@']+@[^\s@']+\.[^\s@']+$/.test(v) ? v.toLowerCase() : null);
const QUESTIONS = [
  { key: 'DOMAIN', text: 'Your domain', preset: () => 'vidzzora.com', check: (v) => (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(v) ? v.toLowerCase() : null), wrong: 'Type it without https:// and without a /.' },
  { key: 'TUNNEL_TOKEN', text: 'Cloudflare Tunnel token (paste the whole command, it stays invisible)', secret: true, check: (v) => v.match(/eyJ[A-Za-z0-9_=-]{40,}/)?.[0] ?? null, wrong: 'That holds no token. It is a long text that starts with eyJ.' },
  { key: 'OPERATOR_NAME', text: 'Your name, shown in the privacy policy' },
  { key: 'CONTACT_EMAIL', text: 'Contact email, shown in the privacy policy', check: email, wrong: 'That is not an email address.' },
  { key: 'SMTP_USER', text: 'Gmail address that sends the letters', check: email, wrong: 'That is not an email address.' },
  { key: 'SMTP_PASSWORD', text: 'Its app password, 16 letters from myaccount.google.com/apppasswords (invisible)', secret: true, check: (v) => (/^[a-z]{16}$/i.test(v.replace(/\s/g, '')) ? v.replace(/\s/g, '') : null), wrong: 'An app password is 16 letters without numbers. It is not the password you sign in to Gmail with.' },
  { key: 'ADMIN_EMAIL', text: 'Your own email for the admin login, not shown on the site', check: email, wrong: 'That is not an email address.' },
];

async function askSettings(values, again) {
  for (const q of QUESTIONS) {
    if (values[q.key] && !again) continue;
    const preset = values[q.key] || q.preset?.() || '';
    const shown = preset ? ` [${q.secret ? 'Enter keeps the old one' : preset}]` : '';
    for (;;) {
      const answer = (await question(`${q.text}${shown}: `, q)) || preset;
      if (!answer) continue;
      const good = answer.includes("'") ? null : q.check ? q.check(answer) : answer;
      if (good) {
        values[q.key] = good;
        break;
      }
      note(q.wrong ?? "It cannot contain the ' character.");
    }
    save(values);
  }
}

async function askPassword() {
  for (;;) {
    const first = await question('Choose the admin password (12 or more characters, with a number; invisible): ', { secret: true });
    if (first.length < 12 || Buffer.byteLength(first) > 72 || !/[A-Za-z]/.test(first) || !/\d/.test(first)) note('It needs 12 to 72 characters, with at least one letter and one number.');
    else if (first !== (await question('The same password again: ', { secret: true }))) note('The two are not the same.');
    else return first;
  }
}

/** Keys that this PC already has for start.bat, and passwords nobody needs to know. */
function fillIn(values) {
  const backend = readEnv(join(BACKEND, '.env'));
  const engine = readEnv(join(ENGINE, '.env'));
  const copy = (from, keys) => {
    for (const k of keys) if (!values[k] && from[k]) values[k] = unquote(from[k]);
  };
  copy(backend, ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY', 'GEMINI_MODEL', 'POLLINATIONS_TOKEN', 'GROQ_API_KEY', 'GROQ_MODEL', 'OPENROUTER_API_KEY', 'OPENROUTER_MODEL', 'CEREBRAS_API_KEY', 'CEREBRAS_MODEL', 'NVIDIA_API_KEY', 'NVIDIA_MODEL', 'SCRIPT_CLOUDFLARE_ACCOUNT_ID', 'SCRIPT_CLOUDFLARE_API_TOKEN']);
  copy(engine, ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN']);
  values.SCRIPT_PROVIDER ||= 'auto';
  values.SMTP_HOST ||= 'smtp.gmail.com';
  for (const k of ['DB_PASSWORD', 'JWT_SECRET', 'TOKEN_ENCRYPTION_KEY', 'VF_API_TOKEN']) values[k] ||= randomBytes(32).toString('hex');
  // Gmail sends only from its own address.
  if (values.SMTP_HOST === 'smtp.gmail.com') values.MAIL_FROM = `Vidzzora <${values.SMTP_USER}>`;
  if (!values.GOOGLE_CLIENT_ID) note('There are no Google keys in backend/.env, so channels cannot be connected yet.');
  save(values);
}

const isRunning = (service) => Boolean(compose(['ps', '-q', '--status', 'running', service], { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' }).stdout?.trim());

function keepCopy() {
  mkdirSync(join(DEPLOY, 'backups'), { recursive: true });
  const name = `vidzzora-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}-before-update.dump`;
  const file = join(DEPLOY, 'backups', name);
  const out = openSync(`${file}.part`, 'w');
  const res = compose(['exec', '-T', 'db', 'pg_dump', '-U', 'vidzzora', '-Fc', '--no-owner', 'vidzzora'], { stdio: ['ignore', out, 'inherit'] });
  closeSync(out);
  if (res.status !== 0 || !statSync(`${file}.part`).size) {
    rmSync(`${file}.part`, { force: true });
    stop('The database could not be copied, so nothing was changed.');
  }
  renameSync(`${file}.part`, file);
  note(`Saved deploy/backups/${name}`);
}

/** The password goes in through a pipe, so it is never part of a command that others can list. */
const setAdmin = (values, password) =>
  must(['run', '--rm', '-T', 'backend', 'node', 'dist/database/sole-admin.js', values.ADMIN_EMAIL, values.OPERATOR_NAME], 'The admin account could not be set.', { input: `${password}\n`, stdio: ['pipe', 'inherit', 'inherit'] });

/** Signs in at Gmail without sending anything. Empty when it works, otherwise the reason. */
async function mailProblem(values) {
  const { createTransport } = createRequire(join(BACKEND, 'package.json'))('nodemailer');
  try {
    await createTransport({ host: values.SMTP_HOST, port: 587, requireTLS: true, auth: { user: values.SMTP_USER, pass: values.SMTP_PASSWORD }, connectionTimeout: 15_000 }).verify();
    return '';
  } catch (e) {
    return e.code === 'EAUTH' ? 'Gmail refused this address and app password. Make a new app password while signed in to that same Gmail account.' : `Gmail could not be reached: ${e.message}`;
  }
}

const answers = async (url) => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(5000) })).ok;
  } catch {
    return false;
  }
};
const worksHere = () => compose(['exec', '-T', 'web', 'wget', '-qO-', '-T', '5', 'http://127.0.0.1:8080/api/health/ready'], { stdio: 'ignore' }).status === 0;

async function online(again = false) {
  for (const f of ['kokoro/kokoro-v1.0.onnx', 'kokoro/voices-v1.0.bin']) if (!existsSync(join(ENGINE, 'models', f))) stop('The voice model is missing. Run setup.bat first.');
  const values = load();
  if (QUESTIONS.some((q) => !values[q.key]) || again) {
    if (!process.stdin.isTTY) stop('The first time, run this in a window, because it asks some questions.');
    say('Questions (each is asked once)');
    await askSettings(values, again);
  }
  fillIn(values);
  // Asked now, so that you can walk away while it builds. Kept nowhere: Vidzzora saves only a hash of it.
  const password = values.ADMIN_READY === values.ADMIN_EMAIL ? '' : await askPassword();

  if (isRunning('db')) {
    say('Keeping a copy of the database from before this update');
    keepCopy();
  }
  say('Building the site (10 to 20 minutes the first time)');
  must(['build'], 'The build failed. Its last lines above say why. If the site was online, it still runs as before.');
  must(['up', '-d', '--wait', 'db'], 'The database did not start.');
  const prepared = compose(['run', '--rm', '-T', 'backend', 'node', 'dist/database/first-admin.js', values.ADMIN_EMAIL, values.OPERATOR_NAME], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  if (prepared.status !== 0) stop(`The database could not be prepared.\n${prepared.stderr}`);
  if (password) {
    say('Admin account');
    setAdmin(values, password);
    values.ADMIN_READY = values.ADMIN_EMAIL;
    save(values);
  }
  say('Starting');
  must(['up', '-d', '--remove-orphans'], 'Not every part could start. Look at: node scripts/online.mjs logs');

  const site = `https://${values.DOMAIN}`;
  const reached = async (tries) => {
    for (let i = 0; i < tries; i++) {
      if (await answers(`${site}/api/health/ready`)) return true;
      await sleep(3000);
    }
    return false;
  };
  let up = await reached(20);
  if (!up && worksHere()) {
    say('Vidzzora runs on this PC. Now Cloudflare must send visitors to it');
    note('In Cloudflare, open Networking > Tunnels. Your tunnel must say Healthy.');
    note(`Open it, then Routes > Add route > Published application: ${values.DOMAIN} to http://web:8080`);
    note('Waiting up to 10 minutes. You can also close this window and check the address yourself.');
    up = await reached(200);
    if (!up) stop(`${site} does not reach this PC yet. Look at: node scripts/online.mjs logs`);
  }
  if (up) {
    process.exitCode = spawnSync(process.execPath, [join(ROOT, 'scripts', 'smoke.mjs'), site, '--pc'], { stdio: 'inherit' }).status ?? 1;
    console.log(`Vidzzora is online: ${site}\nIt stays online while this PC is on and Docker Desktop runs. You can close this window.\n`);
    return;
  }
  stop('Vidzzora did not start. Look at: node scripts/online.mjs logs');
}

const commands = {
  start: () => online(),
  settings: () => online(true),
  stop: async () => {
    must(['stop'], 'It could not be stopped.');
    console.log('\nThe site is offline. Accounts and videos are kept. go-online.bat brings it back.\n');
  },
  admin: async () => {
    const values = load();
    if (!isRunning('db')) stop('Put the site online first.');
    for (;;) {
      const answer = email((await question(`Email of the only admin [${values.ADMIN_EMAIL}]: `)) || values.ADMIN_EMAIL);
      if (answer) {
        values.ADMIN_EMAIL = answer;
        break;
      }
      note('That is not an email address.');
    }
    setAdmin(values, await askPassword());
    values.ADMIN_READY = values.ADMIN_EMAIL;
    save(values);
    note('Use the same email in Cloudflare Access.');
  },
  mail: async () => {
    const values = load();
    if (!isRunning('db')) stop('Put the site online first.');
    for (const key of ['SMTP_USER', 'SMTP_PASSWORD']) {
      const q = QUESTIONS.find((x) => x.key === key);
      for (;;) {
        const answer = (await question(`${q.text}${q.secret ? '' : ` [${values[key]}]`}: `, q)) || (q.secret ? '' : values[key]);
        const good = answer && q.check(answer);
        if (good) {
          values[key] = good;
          break;
        }
        note(q.wrong);
      }
    }
    values.SMTP_HOST = 'smtp.gmail.com';
    values.MAIL_FROM = `Vidzzora <${values.SMTP_USER}>`;
    say('Trying it at Gmail');
    const problem = await mailProblem(values);
    if (problem) stop(`${problem} Nothing was changed.`);
    save(values);
    say('Restarting the part that sends the letters');
    must(['up', '-d', '--no-build', '--no-deps', '--wait', 'backend'], 'It did not start again. Look at: node scripts/online.mjs logs');
    console.log('\nGmail accepted it. On the site, press "Send the link again".\n');
  },
  logs: async () => {
    compose(['ps']);
    compose(['logs', '--tail', '60', 'tunnel', 'web', 'backend', 'engine']);
  },
};
const wanted = process.argv[2] ?? 'start';
if (!Object.hasOwn(commands, wanted)) stop(`Unknown command "${wanted}". Use one of: ${Object.keys(commands).join(', ')}.`);
if (spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) stop('Docker is not running. Open Docker Desktop, wait until it says "Engine running", then try again.');
if (wanted !== 'start' && wanted !== 'settings' && !existsSync(SETTINGS)) stop('The site was never put online from this PC. Start with go-online.bat');
await commands[wanted]();
