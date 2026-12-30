import { JwtService } from '@nestjs/jwt';
import { ChannelsService } from './channels.service';
import { ReconnectNeededError, YoutubeService } from './youtube.service';
import { readCookie } from './connect-cookie';

const UPLOAD = 'https://www.googleapis.com/auth/youtube.upload';
const READ = 'https://www.googleapis.com/auth/youtube.readonly';
const config = {
  corsOrigin: 'http://localhost:5173',
  tokenEncryptionKey: 'a'.repeat(64),
  youtube: { mode: 'live', clientId: 'id', clientSecret: 'secret', redirectUri: 'http://localhost:3000/api/channels/youtube/callback' },
} as never;
const user = (id: string) => ({ id, email: `${id}@b.c`, role: 'CREATOR' }) as never;

type Row = Record<string, unknown>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function setup(tokenReply = () => json(200, { access_token: 'a', refresh_token: 'refresh-1', scope: `${UPLOAD} ${READ}` })) {
  const rows: Row[] = [];
  const match = (r: Row, w: Row) => Object.entries(w).every(([k, v]) => r[k] === v);
  const repo = {
    findOne: async ({ where }: { where: Row }) => rows.find((r) => match(r, where)) ?? null,
    exist: async ({ where }: { where: Row }) => rows.some((r) => match(r, where)),
    find: async ({ where }: { where: Row }) => rows.filter((r) => match(r, where)),
    create: (x: Row) => x,
    save: async (x: Row) => {
      const old = rows.find((r) => r.id === x.id);
      if (old) return Object.assign(old, x);
      const row = { id: `c${rows.length + 1}`, ...x };
      rows.push(row);
      return row;
    },
    delete: async (w: Row) => rows.splice(rows.findIndex((r) => match(r, w)), 1),
    createQueryBuilder: () => {
      let want = { id: '', ownerId: '' };
      const qb = { addSelect: () => qb, where: (_: string, p: { id: string; ownerId: string }) => ((want = p), qb), getOne: async () => rows.find((r) => r.id === want.id && r.ownerId === want.ownerId) ?? null };
      return qb;
    },
  };
  const revoked: string[] = [];
  jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
    const u = String(url);
    if (u.endsWith('/token')) return tokenReply();
    if (u.endsWith('/revoke')) return revoked.push(String((init!.body as URLSearchParams).get('token'))), json(200, {});
    return json(200, { items: [{ id: 'UC1', snippet: { title: 'My channel' } }] });
  });
  const youtube = new YoutubeService(config);
  const users = { findById: async (id: string) => ({ id, email: `${id}@b.c`, role: 'CREATOR', isActive: true }) };
  const service = new ChannelsService(repo as never, config, youtube, new JwtService({ secret: 's'.repeat(16) }), { record: async () => undefined } as never, users as never);
  const connect = async (id: string, cookie?: string) => {
    const { url, nonce } = await service.connectUrl(user(id));
    return service.handleCallback('code', new URL(url).searchParams.get('state')!, undefined, cookie ?? nonce);
  };
  return { rows, revoked, youtube, service, connect };
}

describe('connecting a YouTube channel', () => {
  afterEach(() => jest.restoreAllMocks());

  it('saves each user their own channel, with the sign-in encrypted', async () => {
    const { rows, service, connect } = setup();
    expect(await connect('u1')).toBe('http://localhost:5173/channels?connected=1');
    await connect('u2');
    await connect('u1');
    expect(rows.map((r) => r.ownerId)).toEqual(['u1', 'u2']);
    expect(rows[0].encryptedRefreshToken).not.toContain('refresh-1');
    expect(await service.refreshTokenFor('c1', 'u1')).toBe('refresh-1');
    await expect(service.refreshTokenFor('c1', 'u2')).rejects.toThrow('connected again');
    expect(await service.list(user('u2'))).toHaveLength(1);
  });

  it('refuses a sign-in finished in another browser', async () => {
    const { rows, service, connect } = setup();
    expect(await connect('u1', 'someone-else')).toContain('error=wrong_browser');
    expect(await service.handleCallback('code', 'not-a-state', undefined, 'x')).toContain('error=expired');
    expect(rows).toHaveLength(0);
  });

  it('explains an unticked permission and wrong keys', async () => {
    const partial = setup(() => json(200, { access_token: 'a', refresh_token: 'r', scope: READ }));
    expect(await partial.connect('u1')).toContain('error=missing_permission');
    const keys = setup(() => json(401, { error: 'invalid_client' }));
    expect(await keys.connect('u1')).toContain('error=bad_keys');
  });

  it('cancels access at Google only when nobody else uses the channel', async () => {
    const { revoked, service, connect } = setup();
    await connect('u1');
    await connect('u2');
    await service.remove('c1', user('u1'));
    expect(revoked).toEqual([]);
    await service.remove('c2', user('u2'));
    expect(revoked).toEqual(['refresh-1']);
  });

  it('asks for a new sign-in when Google no longer accepts the old one', async () => {
    const { youtube } = setup(() => json(400, { error: 'invalid_grant' }));
    const meta = { title: 't', description: '', tags: [], visibility: 'private' as never };
    await expect(youtube.upload('old', __filename, meta)).rejects.toBeInstanceOf(ReconnectNeededError);
  });

  it('says why YouTube did not take a thumbnail', async () => {
    const answers = [json(503, {}), json(200, {}), json(403, { error: { message: "The authenticated user doesn't have permissions to upload and set custom video thumbnails." } }), json(400, { error: { message: 'Bad image' } })];
    const { youtube } = setup();
    jest.spyOn(global, 'fetch').mockImplementation(async (url) => (String(url).includes('/thumbnails/set') ? answers.shift()! : json(200, { access_token: 'a' })));
    youtube.retryMs = 0;
    const send = () => youtube.sendThumbnail('r', 'vid1', __filename);
    expect(await send()).toBeNull(); // the second try worked
    expect(await send()).toBe('verify');
    expect(await send()).toContain('Bad image');
    expect(await youtube.sendThumbnail('r', 'vid1', '/no/such.png')).toContain('missing');
  });

  it('reads one cookie out of the header', () => {
    expect(readCookie('a=1; vidzzora_yt_connect=xyz; b=2', 'vidzzora_yt_connect')).toBe('xyz');
    expect(readCookie(undefined, 'a')).toBeUndefined();
  });
});
