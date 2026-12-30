import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { encryptSecret } from '../src/common/utils/crypto.util';
import { Letter, MailService } from '../src/mail/mail.service';
import { ENGINE_CLIENT, EngineClient } from '../src/render/engine/engine-client';
import { EngineCleanupService } from '../src/render/engine-cleanup.service';

/**
 * Attacks the running app the way another user would. Needs a migrated and seeded test database
 * and ENGINE_MODE, SCRIPT_PROVIDER and YOUTUBE_MODE set to "fake", as in CI:  npm run test:e2e
 */
const PASSWORD = 'Correct-horse-9';
const SECRET = `VICTIM-SECRET-${randomUUID()}`;

interface Account {
  id: string;
  email: string;
  token: string;
}
interface Victim extends Account {
  projectId: string;
  sceneId: string;
  jobId: string;
  channelId: string;
  scheduleId: string;
  publicationId: string;
}

let app: INestApplication;
let db: DataSource;
let jwt: JwtService;
let presetId: string;
let alice: Victim;
let mallory: Account;
let admin: Account;

const http = () => request(app.getHttpServer());
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const call = (method: Method, path: string, token?: string, body?: object) => {
  const r = http()[method](`/api${path}`);
  if (token) r.set('Authorization', `Bearer ${token}`);
  return body ? r.send(body) : r;
};

async function signUp(name: string): Promise<Account> {
  const email = `${name}-${randomUUID().slice(0, 8)}@test.local`;
  const made = await call('post', '/auth/register', undefined, { name, email, password: PASSWORD }).expect(201);
  const login = await call('post', '/auth/login', undefined, { email, password: PASSWORD }).expect(200);
  return { id: made.body.id, email, token: login.body.accessToken };
}

async function connectChannel(who: Account): Promise<string> {
  const start = await call('get', '/channels/youtube/connect', who.token).expect(200);
  const back = new URL(start.body.url);
  const cookie = start.headers['set-cookie'][0].split(';')[0];
  const done = await http().get(back.pathname + back.search).set('Cookie', cookie).expect(302);
  expect(done.headers.location).toContain('connected=1');
  return (await call('get', '/channels', who.token)).body[0].id;
}

async function newProject(who: Account, title: string): Promise<string> {
  const res = await call('post', '/projects', who.token, { title, topic: `${title}, explained`, presetId }).expect(201);
  return res.body.id;
}

beforeAll(async () => {
  if ([process.env.ENGINE_MODE, process.env.SCRIPT_PROVIDER, process.env.YOUTUBE_MODE].some((m) => m !== 'fake')) {
    throw new Error('Run these tests on a test database, with ENGINE_MODE, SCRIPT_PROVIDER and YOUTUBE_MODE set to fake.');
  }
  const ref = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configureApp(ref.createNestApplication(), 'http://localhost:5173');
  await app.init();
  db = app.get(getDataSourceToken());
  jwt = app.get(JwtService, { strict: false });

  admin = { ...(await signUp('Boss')) };
  await db.query(`UPDATE users SET role = 'ADMIN' WHERE id = $1`, [admin.id]);
  const again = await call('post', '/auth/login', undefined, { email: admin.email, password: PASSWORD });
  admin.token = again.body.accessToken;
  mallory = await signUp('Mallory');
  const a = await signUp('Alice');
  presetId = (await call('get', '/presets', a.token)).body[0].id;

  const projectId = await newProject(a, 'Alice private video');
  const written = await call('post', `/projects/${projectId}/generate-script`, a.token).expect(200);
  const channelId = await connectChannel(a);
  const schedule = await call('post', '/schedules', a.token, { name: 'Alice daily', channelId, presetId, timeOfDay: '23:59', topics: ['Alice secret topic'], isActive: false }).expect(201);
  const [job] = await db.query(`INSERT INTO render_jobs (project_id, engine_job_id, started_by_id, state) VALUES ($1, 'x', $2, 'done') RETURNING id`, [projectId, a.id]);
  const [pub] = await db.query(
    `INSERT INTO publications (project_id, channel_id, scheduled_for) VALUES ($1, $2, now() + interval '30 days') RETURNING id`,
    [projectId, channelId],
  );
  const locked = encryptSecret(SECRET, process.env.TOKEN_ENCRYPTION_KEY!);
  await db.query(`INSERT INTO cloned_voices (user_id, voice_id, name, seconds, consented_at) VALUES ($1, gen_random_uuid(), 'Alice voice', 20, now())`, [a.id]);
  await db.query(`INSERT INTO image_accounts (user_id, method, account_id, account_name, encrypted_secret) VALUES ($1, 'token', $2, 'Alice CF', $3)`, [a.id, 'a'.repeat(32), locked]);
  await db.query(`UPDATE channels SET encrypted_refresh_token = $2 WHERE id = $1`, [channelId, locked]);
  alice = { ...a, projectId, sceneId: written.body.scenes[0].id, jobId: job.id, channelId, scheduleId: schedule.body.id, publicationId: pub.id };
}, 60_000);

afterAll(async () => {
  if (db && alice) await db.query(`DELETE FROM users WHERE id = ANY($1)`, [[alice.id, mallory.id, admin.id]]);
  await app?.close();
});

/** Every route that takes an id, aimed at Alice's records. */
const attacks = (): [Method, string, object?][] => {
  const p = `/projects/${alice.projectId}`;
  return [
    ['get', p],
    ['patch', p, { title: 'stolen' }],
    ['delete', p],
    ['post', `${p}/generate-script`],
    ['get', `${p}/lint`],
    ['post', `${p}/fix-scenes`],
    ['post', `${p}/approve`],
    ['get', `${p}/scenes`],
    ['post', `${p}/scenes`, { narration: 'stolen words', imagePrompt: 'stolen picture' }],
    ['patch', `/scenes/${alice.sceneId}`, { narration: 'stolen words' }],
    ['post', `/scenes/${alice.sceneId}/rewrite`],
    ['delete', `/scenes/${alice.sceneId}`],
    ['post', `${p}/render`],
    ['post', `${p}/accept-images`],
    ['get', `${p}/render-jobs`],
    ['get', `/render-jobs/${alice.jobId}`],
    ['get', `${p}/media`],
    ['post', `${p}/scenes/1/regen-image`, {}],
    ['post', `${p}/youtube-details`],
    ['patch', `${p}/youtube-details`, { youtubeTitle: 'stolen' }],
    ['post', `${p}/autopilot`, { on: true }],
    ['get', `${p}/narration`],
    ['put', `${p}/narration/mode`, { mode: 'RECORDING' }],
    ['put', `${p}/narration/narrator`, { voiceId: null }],
    ['post', `${p}/narration/generate`],
    ['post', `${p}/narration/generate/1`],
    ['delete', `${p}/narration/1`],
    ['post', `${p}/publications`, { channelId: alice.channelId, now: true }],
    ['delete', `/publications/${alice.publicationId}`],
    ['get', `/channels/${alice.channelId}`],
    ['patch', `/channels/${alice.channelId}`, { title: 'stolen' }],
    ['delete', `/channels/${alice.channelId}`],
    ['get', `/schedules/${alice.scheduleId}`],
    ['patch', `/schedules/${alice.scheduleId}`, { name: 'stolen' }],
    ['delete', `/schedules/${alice.scheduleId}`],
    ['post', `/schedules/${alice.scheduleId}/run-now`],
  ];
};

const snapshot = () =>
  Promise.all([
    db.query(`SELECT title, status, auto_state, voice_mode, youtube_title, owner_id FROM video_projects WHERE owner_id = $1`, [alice.id]),
    db.query(`SELECT id, narration FROM scenes WHERE project_id = $1 ORDER BY "index"`, [alice.projectId]),
    db.query(`SELECT * FROM channels WHERE owner_id = $1`, [alice.id]),
    db.query(`SELECT * FROM schedules WHERE owner_id = $1`, [alice.id]),
    db.query(`SELECT * FROM publications WHERE project_id = $1`, [alice.projectId]),
    db.query(`SELECT * FROM cloned_voices WHERE user_id = $1`, [alice.id]),
    db.query(`SELECT * FROM image_accounts WHERE user_id = $1`, [alice.id]),
  ]);

describe('one user against another', () => {
  it('refuses every route aimed at another user, the admin included, and changes nothing', async () => {
    const before = await snapshot();
    const open: string[] = [];
    for (const thief of [mallory, admin]) {
      for (const [method, path, body] of attacks()) {
        const res = await call(method, path, thief.token, body);
        const leaked = /Alice|secret topic/.test(JSON.stringify(res.body));
        if (![403, 404].includes(res.status) || leaked) open.push(`${thief === admin ? 'admin' : 'user'} ${method} ${path} -> ${res.status}${leaked ? ' LEAK' : ''}`);
      }
    }
    expect(open).toEqual([]);
    expect(await snapshot()).toEqual(before);
  }, 30_000);

  it('shows a user only their own lists, keys and accounts', async () => {
    for (const path of ['/projects', '/projects?search=Alice', '/channels', '/schedules', '/publications', `/publications?channelId=${alice.channelId}`, '/dashboard', '/voice/clone', '/images/account']) {
      const res = await call('get', path, mallory.token).expect(200);
      expect(JSON.stringify(res.body)).not.toMatch(/Alice/);
    }
    expect((await call('get', '/voice/clone', mallory.token)).body.ready).toBe(false);
    expect((await call('get', '/images/account', mallory.token)).body.connected).toBe(false);
    await call('get', '/voice/clone/sample', mallory.token).expect(404); // no voice of their own, and nobody else's is used
  });

  it("cannot post to, or schedule on, another user's channel", async () => {
    const own = await newProject(mallory, 'Mallory video');
    await db.query(`UPDATE video_projects SET status = 'READY', video_path = 'x.mp4' WHERE id = $1`, [own]);
    const post = await call('post', `/projects/${own}/publications`, mallory.token, { channelId: alice.channelId, now: true });
    expect([403, 404]).toContain(post.status);
    const body = { name: 'Hijack', channelId: alice.channelId, presetId, timeOfDay: '10:00', topics: ['Mallory topic'] };
    expect([403, 404]).toContain((await call('post', '/schedules', mallory.token, body)).status);
    const channelId = await connectChannel(mallory);
    const mine = await call('post', '/schedules', mallory.token, { ...body, channelId, isActive: false }).expect(201);
    expect([403, 404]).toContain((await call('patch', `/schedules/${mine.body.id}`, mallory.token, { channelId: alice.channelId })).status);
  });

  it('never uploads to a channel of another owner, even if the database says so', async () => {
    const own = await newProject(mallory, 'Mallory upload');
    await db.query(`UPDATE video_projects SET status = 'READY', video_path = 'x.mp4' WHERE id = $1`, [own]);
    const [bad] = await db.query(`INSERT INTO publications (project_id, channel_id, scheduled_for) VALUES ($1, $2, now() + interval '1 day') RETURNING id`, [own, alice.channelId]);
    const { PublishingService } = await import('../src/publishing/publishing.service');
    const { Publication } = await import('../src/publishing/publication.entity');
    const pub = await db.getRepository(Publication).findOneOrFail({ where: { id: bad.id }, relations: { project: true } });
    expect((await app.get(PublishingService, { strict: false }).uploadOne(pub)).status).toBe('FAILED');
  });

  it('refuses to finish a channel sign-in that another browser started', async () => {
    const start = await call('get', '/channels/youtube/connect', mallory.token);
    const back = new URL(start.body.url);
    const res = await http().get(back.pathname + back.search);
    expect(res.headers.location).toContain('error=wrong_browser');
  });

  it('keeps stolen keys useless: no answer ever contains a saved key', async () => {
    for (const path of ['/auth/me', '/voice/clone', '/images/account', '/channels', `/channels/${alice.channelId}`, '/schedules', '/publications', `/projects/${alice.projectId}`]) {
      const text = JSON.stringify((await call('get', path, alice.token).expect(200)).body);
      expect(text).not.toContain(SECRET);
      expect(text).not.toMatch(/encrypted|passwordHash|tokenVersion|\$2b\$/i);
    }
  });
});

describe('sign-in', () => {
  it('asks for a login on every route except the few public ones', async () => {
    const router = (app.getHttpAdapter().getInstance() as { router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] } }).router;
    const open: string[] = [];
    for (const { route } of router.stack.filter((l) => l.route)) {
      for (const m of Object.keys(route!.methods).filter((x) => ['get', 'post', 'put', 'patch', 'delete'].includes(x))) {
        const path = route!.path.replace(/:index|:n\b/g, '1').replace(/:voiceId/g, 'nobody').replace(/:id/g, randomUUID());
        const res = await http()[m as Method](path);
        if (res.status !== 401) open.push(`${m} ${route!.path}`);
      }
    }
    expect(open.sort()).toEqual([
      'get /api/channels/youtube/callback',
      'get /api/health',
      'get /api/health/ready',
      'get /api/presets/:id/cover',
      'get /api/settings',
      'get /api/voice/narrators/:voiceId/sample',
      'post /api/auth/confirm-email',
      'post /api/auth/confirm-email/resend',
      'post /api/auth/forgot-password',
      'post /api/auth/login',
      'post /api/auth/register',
      'post /api/auth/reset-password',
      'post /api/browser-errors',
      'post /api/visits',
    ]);
  });

  it('refuses tokens made for something else, forged tokens and unsigned ones', async () => {
    const [{ token_version: tv }] = await db.query(`SELECT token_version FROM users WHERE id = $1`, [alice.id]);
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: alice.id, tv })).toString('base64url')}.`;
    const wrongKey = new JwtService({ secret: 'x'.repeat(40) }).sign({ sub: alice.id, tv });
    const media = (await call('get', `/projects/${alice.projectId}/media`, alice.token)).body.token;
    const otherPurpose = jwt.sign({ sub: alice.id, tv, purpose: 'youtube-connect' });
    for (const bad of [none, wrongKey, media, otherPurpose]) await call('get', '/auth/me', bad).expect(401);
  });

  it('does not let a sign-up choose its role, nor a creator reach the admin panel', async () => {
    await call('post', '/auth/register', undefined, { name: 'Eve', email: `eve-${randomUUID()}@test.local`, password: PASSWORD, role: 'ADMIN' }).expect(400);
    for (const path of ['/admin/users', '/admin/overview', '/admin/audit-logs', '/admin/settings', '/admin/plans', '/admin/style-tests', '/admin/visits', '/presets/options']) {
      await call('get', path, mallory.token).expect(403);
    }
    await call('patch', `/admin/users/${mallory.id}`, mallory.token, { role: 'ADMIN' }).expect(403);
  });

  it('ends picture and video links when the user logs out', async () => {
    await db.query(`UPDATE video_projects SET engine_project_id = 'e' WHERE id = $1`, [alice.projectId]);
    const { token } = (await call('get', `/projects/${alice.projectId}/media`, alice.token)).body;
    const link = `/projects/${alice.projectId}/media/video?t=${token}`;
    await call('get', link).expect(404); // allowed, but the fake engine has no files
    await call('get', `/projects/${randomUUID()}/media/video?t=${token}`).expect(401);
    await call('post', '/auth/logout', alice.token).expect(204);
    await call('get', link).expect(401);
    await call('get', '/auth/me', alice.token).expect(401);
    alice.token = (await call('post', '/auth/login', undefined, { email: alice.email, password: PASSWORD })).body.accessToken;
  });

  it('stops password guessing', async () => {
    const email = `victim-${randomUUID()}@test.local`;
    const answers: number[] = [];
    for (let i = 0; i < 12; i++) answers.push((await call('post', '/auth/login', undefined, { email, password: `guess-${i}` })).status);
    expect(answers.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(answers.at(-1)).toBe(429);
  }, 20_000);
});

describe('bad input', () => {
  it('answers with a plain message, never a crash or a stack trace', async () => {
    const t = mallory.token;
    const nul = await call('post', '/projects', t, { title: 'a\u0000bcd', topic: 'a\u0000bcdef', presetId });
    const id = await call('get', "/projects/1' OR '1'='1", t);
    const page = await call('get', '/projects?limit=100000', t);
    const json = await http().post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
    const big = await call('post', '/projects', t, { title: 'x'.repeat(300_000), topic: 'abcdef', presetId });
    const sql = await call('get', `/projects?search=${encodeURIComponent("' OR 1=1 --")}`, t);
    const array = await call('get', '/channels/youtube/callback?code[]=a&state[]=b');
    expect([nul.status, id.status, page.status, json.status, big.status, sql.status, array.status]).toEqual([400, 400, 400, 400, 413, 200, 302]);
    expect(sql.body.total).toBe(0);
    for (const r of [nul, id, page, json, big]) expect(JSON.stringify(r.body)).not.toMatch(/ at \/|\\n|node_modules|QueryFailed|invalid byte/);
  });

  it('sends security headers and does not repeat link tokens in errors', async () => {
    const res = await call('get', `/projects/${alice.projectId}/media/video?t=abc123secret`);
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).not.toContain('abc123secret');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' });
  });
});

describe('monitoring', () => {
  it('tells an uptime monitor that the site works, without saying more', async () => {
    const res = await call('get', '/health/ready').expect(200);
    expect(res.body).toEqual({ status: 'ok', database: 'ok', engine: 'off' });
  });

  it('counts visits by page, takes no made-up page names, and shows the counts to the admin', async () => {
    const terms = async () => {
      const list: { page: string; views: number; measured: number; slow: number }[] = (await call('get', '/admin/visits?days=1', admin.token).expect(200)).body;
      return list.find((v) => v.page === 'terms') ?? { views: 0, measured: 0, slow: 0 };
    };
    const before = await terms();
    await call('post', '/visits', undefined, { page: 'terms' }).expect(204);
    await call('post', '/visits', undefined, { page: 'terms', loadMs: 4000 }).expect(204);
    await call('post', '/visits', undefined, { page: '/made-up' }).expect(400);
    const after = await terms();
    expect([after.views - before.views, after.measured - before.measured, after.slow - before.slow]).toEqual([2, 1, 1]);
  });

  it('takes an error from a browser, but not an endless one', async () => {
    await call('post', '/browser-errors', undefined, { message: 'x is not a function', page: '/projects' }).expect(204);
    await call('post', '/browser-errors', undefined, { message: 'x'.repeat(5000), page: '/' }).expect(400);
  });
});

describe('emails and leaving', () => {
  const letters: Letter[] = [];
  let on: jest.SpyInstance;
  const tokenOf = (letter: Letter) => letter.link.split('#')[1];
  const signUp = async () => {
    const email = `new-${randomUUID()}@test.local`;
    const res = await call('post', '/auth/register', undefined, { name: 'New Person', email, password: PASSWORD }).expect(201);
    return { email, id: res.body.id as string, body: res.body };
  };
  const logIn = (email: string, password = PASSWORD) => call('post', '/auth/login', undefined, { email, password });

  beforeAll(() => {
    const mail = app.get(MailService, { strict: false });
    on = jest.spyOn(mail, 'isOn', 'get').mockReturnValue(true);
    jest.spyOn(mail, 'send').mockImplementation((l) => void letters.push(l));
  });
  beforeEach(() => {
    letters.length = 0;
  });
  afterAll(() => jest.restoreAllMocks());

  it('lets nobody in before they confirm the address, unless email is not set up', async () => {
    const { email, body } = await signUp();
    expect(body.needsConfirmation).toBe(true);
    const refused = await logIn(email);
    expect(refused.status).toBe(403);
    expect(refused.body.details).toEqual({ code: 'EMAIL_NOT_CONFIRMED' });
    expect((await logIn(email, 'Wrong-pass-1')).status).toBe(401); // the reason is only for whoever knows the password
    on.mockReturnValue(false);
    expect((await logIn(email)).status).toBe(200);
    on.mockReturnValue(true);
    expect(letters.map((l) => l.to)).toEqual([email]);
    await call('post', '/auth/confirm-email', undefined, { token: tokenOf(letters[0]) }).expect(204);
    expect((await logIn(email)).status).toBe(200);
  });

  it('gives the same answer for an unknown address, and writes to nobody', async () => {
    const { email } = await signUp();
    letters.length = 0;
    const known = await call('post', '/auth/forgot-password', undefined, { email });
    const unknown = await call('post', '/auth/forgot-password', undefined, { email: `nobody-${randomUUID()}@test.local` });
    expect([known.status, unknown.status]).toEqual([204, 204]);
    expect(letters.map((l) => l.to)).toEqual([email]);
  });

  it('a reset link works once, ends every session and is only for its own purpose', async () => {
    const { email } = await signUp();
    const confirm = tokenOf(letters[0]);
    await call('post', '/auth/confirm-email', undefined, { token: confirm }).expect(204);
    const session = (await logIn(email)).body.accessToken;
    await call('post', '/auth/forgot-password', undefined, { email }).expect(204);
    const token = tokenOf(letters[1]);
    const password = 'Brand-new-pass-1';
    await call('get', '/auth/me', token).expect(401); // a link is not a login
    for (const wrong of [confirm, session, 'x']) await call('post', '/auth/reset-password', undefined, { token: wrong, password }).expect(400);
    await call('post', '/auth/reset-password', undefined, { token, password: 'Creator@12345' }).expect(400); // public sample password
    await call('post', '/auth/reset-password', undefined, { token, password }).expect(204);
    await call('post', '/auth/reset-password', undefined, { token, password: 'Another-pass-1' }).expect(400);
    await call('get', '/auth/me', session).expect(401);
    expect((await logIn(email)).status).toBe(401);
    expect((await logIn(email, password)).status).toBe(200);
  }, 30_000);

  it('does not flood an inbox', async () => {
    const email = `flood-${randomUUID()}@test.local`;
    const answers: number[] = [];
    for (let i = 0; i < 6; i++) answers.push((await call('post', '/auth/forgot-password', undefined, { email })).status);
    expect(answers).toEqual([204, 204, 204, 204, 204, 429]);
  });

  it('deletes an account with everything in it, and nothing of anybody else', async () => {
    const before = await snapshot();
    const { email, id } = await signUp();
    await call('post', '/auth/confirm-email', undefined, { token: tokenOf(letters[0]) }).expect(204);
    const token = (await logIn(email)).body.accessToken as string;
    const channelId = await connectChannel({ id, email, token });
    const projectId = await newProject({ id, email, token }, 'Leaving soon');
    const engineId = `e-${randomUUID()}`;
    await db.query(`UPDATE video_projects SET engine_project_id = $2, status = 'RENDERING' WHERE id = $1`, [projectId, engineId]);
    const [{ voice_id: voiceId }] = await db.query(
      `INSERT INTO cloned_voices (user_id, voice_id, name, seconds, consented_at) VALUES ($1, gen_random_uuid(), 'Mine', 20, now()) RETURNING voice_id`,
      [id],
    );
    await call('post', '/account/delete', token, { password: 'Wrong-pass-1' }).expect(400);
    await call('post', '/account/delete', token, { password: PASSWORD }).expect(409);
    await db.query(`UPDATE video_projects SET status = 'READY' WHERE id = $1`, [projectId]);
    await call('post', '/account/delete', token, { password: PASSWORD }).expect(204);

    await call('get', '/auth/me', token).expect(401);
    expect((await logIn(email)).status).toBe(401);
    for (const [table, column, value] of [['users', 'id', id], ['channels', 'id', channelId], ['video_projects', 'id', projectId]]) {
      expect(await db.query(`SELECT 1 FROM ${table} WHERE ${column} = $1`, [value])).toEqual([]);
    }
    expect(await db.query(`SELECT 1 FROM audit_logs WHERE actor_email = $1 OR details::text ILIKE $2 OR details::text LIKE '%Leaving soon%'`, [email, `%${email}%`])).toEqual([]);
    expect(await snapshot()).toEqual(before);

    // The engine is asked to delete the files, again and again until it does.
    const cleanup = app.get(EngineCleanupService, { strict: false });
    const engine = app.get<EngineClient>(ENGINE_CLIENT, { strict: false });
    const waiting = () => db.query(`SELECT 1 FROM engine_cleanups WHERE engine_project_id = $1`, [engineId]);
    const remove = jest.spyOn(engine, 'deleteProject').mockRejectedValue(new Error('the engine is off'));
    const removeVoice = jest.spyOn(engine, 'deleteClone');
    await cleanup.run();
    expect(removeVoice).toHaveBeenCalledWith(voiceId);
    expect(await waiting()).toHaveLength(1);
    remove.mockResolvedValue(undefined);
    await cleanup.run();
    expect(remove).toHaveBeenCalledWith(engineId);
    expect(await waiting()).toHaveLength(0);
  }, 30_000);

  it("hands the admin's work to a creator, but never the admin's cloned voice", async () => {
    const boss = await signUp();
    await db.query(`UPDATE users SET role = 'ADMIN' WHERE id = $1`, [boss.id]);
    const heir = await signUp();
    await db.query(`INSERT INTO cloned_voices (user_id, voice_id, name, seconds, consented_at) VALUES ($1, gen_random_uuid(), 'Boss voice', 20, now())`, [boss.id]);
    const { AdminService } = await import('../src/admin/admin.service');
    await app.get(AdminService, { strict: false }).handOver({ id: boss.id, email: boss.email, role: 'ADMIN' } as never, heir.id);
    expect(await db.query(`SELECT user_id FROM cloned_voices WHERE name = 'Boss voice'`)).toEqual([{ user_id: boss.id }]);
    await db.query(`DELETE FROM users WHERE id = ANY($1)`, [[boss.id, heir.id]]);
  });

  it('does not let the admin account delete itself', async () => {
    await call('post', '/account/delete', admin.token, { password: PASSWORD }).expect(403);
  });
});
