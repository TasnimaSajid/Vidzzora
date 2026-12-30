// A quick look at a running Vidzzora after every update: node scripts/smoke.mjs https://YOUR-DOMAIN
// It only reads. Without an address it checks the one on this computer.
// With --pc: the site runs on your own PC, where videos have no address of their own.
const onPc = process.argv.includes('--pc');
const site = (process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'http://localhost:5173').replace(/\/+$/, '');
const live = site.startsWith('https://');

const get = (path, options = {}) => fetch(site + path, { redirect: 'manual', signal: AbortSignal.timeout(15_000), ...options });
const need = (ok, why) => {
  if (!ok) throw new Error(why);
};

const checks = {
  'the landing page opens': async () => {
    const res = await get('/');
    need(res.status === 200, `answered ${res.status}`);
    need((await res.text()).includes('<div id="root">'), 'is not the Vidzzora page');
  },
  'an address inside the app opens': async () => need((await get('/login')).status === 200, 'the login page does not open'),
  'the server and its database work': async () => {
    const res = await get('/api/health/ready');
    const body = await res.json().catch(() => ({}));
    need(res.status === 200 && body.database === 'ok', `answered ${res.status} ${JSON.stringify(body)}`);
    if (body.engine === 'down') console.log('     note: the video engine is not answering, so no videos can be made');
  },
  'public settings can be read': async () => need('signupsOpen' in (await (await get('/api/settings')).json()), 'the answer is not what the sign-up page needs'),
  'private data asks for a login': async () => {
    for (const path of ['/api/projects', '/api/channels', '/api/admin/users', '/api/system/status']) need((await get(path)).status === 401, `${path} is open`);
  },
  'a wrong password is refused': async () => {
    const res = await get('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'smoke-test@example.com', password: 'not-a-real-password-1' }) });
    need(res.status === 401, `answered ${res.status}`);
  },
  'answers carry the security headers': async () => need((await get('/api/health')).headers.get('x-content-type-options') === 'nosniff', 'they are missing'),
};
if (live) {
  Object.assign(checks, {
    'http goes to https': async () => {
      const res = await fetch(site.replace('https:', 'http:'), { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
      need([301, 302, 307, 308].includes(res.status) && res.headers.get('location')?.startsWith('https://'), `answered ${res.status}`);
    },
    'browsers are told to stay on https': async () => need((await get('/')).headers.get('strict-transport-security'), 'the header is missing'),
    'search engines find robots.txt': async () => need((await (await get('/robots.txt')).text()).startsWith('User-agent:'), 'it is missing'),
    'a missing file is a real 404': async () => need((await get('/no-such-file.jpg')).status === 404, 'it does not answer 404'),
    'videos come from their own address, not through Cloudflare': async () => {
      const film = '/landing/how/move.mp4';
      const files = `https://files.${new URL(site).hostname}`;
      const moved = await get(film);
      need(moved.status === 302 && moved.headers.get('location') === files + film, `${film} answered ${moved.status} and does not point to ${files}`);
      const res = await fetch(files + film, { method: 'HEAD', signal: AbortSignal.timeout(15_000) }).catch((e) => {
        throw new Error(`${files} cannot be reached (${e.cause?.code ?? e.message}). Check its DNS record and ports 80 and 443 in Oracle`);
      });
      need(res.status === 200 && !res.headers.get('cf-ray'), res.status === 200 ? `${files} goes through Cloudflare. Set its DNS record to "DNS only"` : `answered ${res.status}`);
    },
    'nothing but videos is open on that address': async () => {
      for (const path of ['/', '/login', '/api/health', '/api/admin/users']) {
        const res = await fetch(`https://files.${new URL(site).hostname}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
        need(res.status === 404, `${path} answered ${res.status}`);
      }
    },
    'the sharing picture is there': async () => need((await get('/og.jpg')).headers.get('content-type') === 'image/jpeg', 'it is missing'),
  });
}

/** Not a failure, because the site works without it and the API still checks who is an admin. */
async function adminGate() {
  const closed = async (path) => /cloudflareaccess\.com/.test((await get(path)).headers.get('location') ?? '');
  const open = [];
  for (const path of ['/admin', '/admin/users', '/api/admin/users']) if (!(await closed(path))) open.push(path);
  console.log(open.length ? `note ${open.join(' and ')} opened without the Cloudflare email code.` : 'ok   the admin pages ask for a Cloudflare email code first');
}

if (onPc) {
  delete checks['videos come from their own address, not through Cloudflare'];
  delete checks['nothing but videos is open on that address'];
  checks['videos play'] = async () => {
    const res = await get('/landing/how/move.mp4');
    need(res.status === 200 && res.headers.get('content-type') === 'video/mp4', `answered ${res.status}`);
  };
}

console.log(`\nChecking ${site}\n`);
let failed = 0;
for (const [name, check] of Object.entries(checks)) {
  try {
    await check();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed += 1;
    console.log(`FAIL ${name}: ${e.message}`);
  }
}
if (live) await adminGate().catch((e) => console.log(`note the Cloudflare email code could not be checked: ${e.message}`));
console.log(failed ? `\n${failed} of ${Object.keys(checks).length} checks failed.\n` : '\nEverything works.\n');
process.exitCode = failed ? 1 : 0;
