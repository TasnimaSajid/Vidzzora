// Puts this folder online, the first time and for every update. On Windows: double-click update-server.bat
//   node scripts/deploy.mjs            pack, copy, build on the server, check the site
//   node scripts/deploy.mjs admin      make one email the only admin, with a password you choose
//   node scripts/deploy.mjs backup     download the newest database backup to backups/server
//   node scripts/deploy.mjs rollback   go back to the version before the last update
//   node scripts/deploy.mjs logs       the last messages of the server
//   node scripts/deploy.mjs settings   change deploy/.env on the server, then restart with it
//   node scripts/deploy.mjs shell      open the server
// It asks for the server once and remembers it in .server.json, which holds no password or key.
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { ROOT, WIN, note, say } from './common.mjs';

const SAVED = join(ROOT, '.server.json');
const stop = (why) => {
  console.error(`\nSTOPPED: ${why}\n`);
  process.exit(1);
};

async function askServer() {
  if (!process.stdin.isTTY) stop('The first time, run this in a terminal window, because it asks which server to use.');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  // Files dragged into the window arrive in quotes.
  const ask = async (question, preset = '') => (await rl.question(`${question}${preset ? ` [${preset}]` : ''}: `)).trim().replace(/^["']|["']$/g, '') || preset;
  say('Which server? (asked once; delete .server.json to be asked again)');
  const host = await ask('Its public IP address, from the Oracle page');
  const key = (await ask('The private key file you downloaded from Oracle. You can drag it into this window')).replace(/^~(?=[\\/])/, homedir());
  const user = await ask('User name', 'ubuntu');
  rl.close();
  if (!/^[A-Za-z0-9.:-]+$/.test(host) || host.startsWith('-')) stop(`"${host}" is not a server address.`);
  if (!/^[a-z_][a-z0-9_-]*$/.test(user)) stop(`"${user}" is not a user name.`);
  if (!existsSync(key) || !statSync(key).isFile()) stop(`There is no key file at ${key}`);
  if (key.endsWith('.pub')) stop('That is the public key. Choose the other file, the one that does not end in .pub.');
  return { host, key, user };
}

const isNew = !existsSync(SAVED);
const server = isNew ? await askServer() : JSON.parse(readFileSync(SAVED, 'utf8'));
const target = `${server.user}@${server.host}`;
const options = ['-i', server.key, '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=30'];
/** Runs one command on the server. No shell on this side, so nothing in it is read twice. */
const ssh = (command, { tty = false, ...spawnOptions } = {}) => spawnSync('ssh', [...options, ...(tty ? ['-t'] : []), target, command], { stdio: 'inherit', ...spawnOptions });

if (spawnSync('ssh', ['-V'], { stdio: 'ignore' }).error) stop('This computer has no ssh. In Windows: Settings > System > Optional features > add "OpenSSH Client".');

say(`Connecting to ${server.host}`);
const hello = () => ssh('true', { stdio: ['inherit', 'ignore', 'pipe'], encoding: 'utf8' });
let first = hello();
if (first.status !== 0 && /UNPROTECTED PRIVATE KEY|bad permissions/i.test(first.stderr)) {
  note('Making the key file readable only by you, which ssh asks for.');
  if (WIN) spawnSync('icacls', [server.key, '/inheritance:r', '/grant:r', `${userInfo().username}:R`], { stdio: 'ignore' });
  else spawnSync('chmod', ['600', server.key]);
  first = hello();
}
if (first.status !== 0) {
  console.error(first.stderr);
  if (/IDENTIFICATION HAS CHANGED/.test(first.stderr)) stop(`This is not the server from last time. If you made a new one on purpose, run: ssh-keygen -R ${server.host}`);
  if (/Permission denied/.test(first.stderr)) stop('The server did not accept the key. Check that it is the key of this server, and that the user name is right.');
  stop('The server does not answer. Check the IP address, and that it says "Running" on the Oracle page.');
}
if (isNew) writeFileSync(SAVED, `${JSON.stringify(server, null, 2)}\n`);

const commands = {
  deploy: async () => {
    if (spawnSync(process.execPath, [join(ROOT, 'scripts', 'pack-for-server.mjs')], { stdio: 'inherit' }).status !== 0) process.exit(1);
    say('Copying it to the server');
    const file = 'vidzzora-server.tgz';
    // Run from the folder, because scp reads "C:" in a Windows path as the name of a server.
    const copied = spawnSync('scp', [...options, file, `${target}:${file}`], { cwd: ROOT, stdio: 'inherit' }).status === 0;
    rmSync(join(ROOT, file), { force: true });
    if (!copied) stop('The copy did not arrive. The site still runs the version it had. Run this again.');
    say('Installing it. The first time, it asks a few questions here');
    const done = ssh(`rm -rf vidzzora.new && mkdir vidzzora.new && tar -xzf ${file} -C vidzzora.new && rm ${file} && sudo bash vidzzora.new/deploy/install.sh`, { tty: true });
    if (done.status !== 0) stop('The server could not finish. Its last lines above say why. You can run this again safely.');
    const domain = ssh(`sudo sed -n "s/^DOMAIN='\\(.*\\)'$/\\1/p" vidzzora/deploy/.env`, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }).stdout.trim();
    process.exitCode = spawnSync(process.execPath, [join(ROOT, 'scripts', 'smoke.mjs'), `https://${domain}`], { stdio: 'inherit' }).status ?? 1;
  },
  admin: async () => {
    process.exitCode = ssh('sudo bash vidzzora/deploy/admin.sh', { tty: true }).status ?? 1;
  },
  backup: async () => {
    const dir = join(ROOT, 'backups', 'server');
    mkdirSync(dir, { recursive: true });
    const name = ssh("sudo sh -c 'ls -t vidzzora/deploy/backups/*.dump | head -1'", { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }).stdout.trim().split('/').pop();
    if (!/^vidzzora-[\w-]+\.dump$/.test(name)) stop('There is no backup on the server yet.');
    const out = openSync(join(dir, name), 'w');
    const res = ssh(`sudo cat vidzzora/deploy/backups/${name}`, { stdio: ['ignore', out, 'inherit'] });
    closeSync(out);
    if (res.status !== 0) {
      rmSync(join(dir, name), { force: true });
      stop('The backup could not be copied.');
    }
    note(`Saved backups/server/${name}. It holds your users' email addresses, so keep it private.`);
  },
  rollback: async () => {
    process.exitCode = ssh('sudo bash vidzzora/deploy/rollback.sh', { tty: true }).status ?? 1;
  },
  logs: async () => {
    process.exitCode = ssh('cd vidzzora/deploy && sudo docker compose ps && sudo docker compose logs --tail 60 tunnel web backend engine').status ?? 1;
  },
  settings: async () => {
    process.exitCode = ssh('sudo nano vidzzora/deploy/.env && cd vidzzora && sudo bash deploy/setup.sh', { tty: true }).status ?? 1;
  },
  shell: async () => {
    ssh('exec bash -l', { tty: true });
  },
};
const wanted = process.argv[2] ?? 'deploy';
if (!Object.hasOwn(commands, wanted)) stop(`Unknown command "${wanted}". Use one of: ${Object.keys(commands).join(', ')}.`);
await commands[wanted]();
