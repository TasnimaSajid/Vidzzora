import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { JwtService } from '@nestjs/jwt';
import { Role } from '../common/enums';
import { CloudflareClient, LoginEnded } from './cloudflare.client';
import { ImageAccountNeeded, ImageAccountService } from './image-account.service';

const ACCOUNT = 'a'.repeat(32);
const ana = { id: 'ana', email: 'a@b.c', role: Role.CREATOR } as never;
const ben = { id: 'ben', email: 'b@b.c', role: Role.CREATOR } as never;
const boss = { id: 'boss', email: 'c@b.c', role: Role.ADMIN } as never;
const HOUR = 3_600_000;

function setup() {
  const rows = new Map<string, Record<string, unknown>>();
  const repo = {
    findOne: async ({ where }: { where: { userId: string } }) => rows.get(where.userId) ?? null,
    create: (x: object) => x,
    save: async (x: Record<string, unknown>) => (rows.set(x.userId as string, { ...x }), x),
    update: async ({ userId }: { userId: string }, x: object) => rows.set(userId, { ...rows.get(userId), ...x }),
    delete: async ({ userId }: { userId: string }) => rows.delete(userId),
    createQueryBuilder: () => {
      let id = '';
      const qb = { addSelect: () => qb, where: (_: string, p: { id: string }) => ((id = p.id), qb), getOne: async () => rows.get(id) ?? null };
      return qb;
    },
  };
  let n = 0;
  const tokens = () => ({ accessToken: `access-${++n}`, refreshToken: `refresh-${n}`, expiresAt: Date.now() + HOUR });
  const cloudflare = {
    loginAvailable: true,
    authUrl: (state: string) => `https://dash.cloudflare.com/oauth2/auth?state=${state}`,
    exchangeCode: jest.fn(async () => tokens()),
    renew: jest.fn(async (_refresh: string) => tokens()),
    revoke: jest.fn(async () => undefined),
    accounts: jest.fn(async () => [{ id: ACCOUNT, name: 'Ana' }]),
    assertWorkersAi: jest.fn(async () => undefined),
  };
  const engine = { setImageAccount: jest.fn(async (_id: string, _a: unknown) => undefined) };
  const service = new ImageAccountService(
    repo as never,
    { tokenEncryptionKey: 'b'.repeat(64) } as never,
    engine as never,
    cloudflare as never,
    new JwtService({ secret: 'test' }),
    { record: jest.fn() } as never,
  );
  const state = async (user: never) => new URL((await service.loginUrl(user)).url).searchParams.get('state')!;
  return { service, rows, cloudflare, engine, state };
}

describe('ImageAccountService', () => {
  afterEach(() => jest.useRealTimers());

  it('connects the chosen account and stores its secret encrypted', async () => {
    const { service, rows, engine, state } = setup();
    const view = await service.finishLogin('code', await state(ana), ana);
    expect(view).toMatchObject({ connected: true, method: 'login', accountName: 'Ana' });
    expect(JSON.stringify([view, rows.get('ana')])).not.toMatch(/refresh-1|access-1/);
    expect(await service.sendToEngine('ana')).toBe(true);
    expect(engine.setImageAccount).toHaveBeenCalledWith('ana', { accountId: ACCOUNT, token: 'access-1' });
    expect(await service.sendToEngine('ben')).toBe(false);
  });

  it("refuses a login started by another user", async () => {
    const { service, state, cloudflare } = setup();
    await expect(service.finishLogin('code', await state(ben), ana)).rejects.toThrow('another user');
    expect(cloudflare.exchangeCode).not.toHaveBeenCalled();
  });

  it('refuses a login that covers several accounts', async () => {
    const { service, state, cloudflare, rows } = setup();
    cloudflare.accounts.mockResolvedValue([{ id: ACCOUNT, name: 'A' }, { id: 'c'.repeat(32), name: 'B' }]);
    await expect(service.finishLogin('code', await state(ana), ana)).rejects.toThrow('just one');
    expect(rows.size).toBe(0);
  });

  it('renews a login once, during a long render, with the newest refresh token', async () => {
    const { service, state, cloudflare, engine } = setup();
    await service.finishLogin('code', await state(ana), ana);
    await service.sendToEngine('ana');
    await service.keepFresh(['ana']);
    expect(cloudflare.renew).not.toHaveBeenCalled();
    jest.useFakeTimers({ now: Date.now() + HOUR - 5 * 60_000, doNotFake: ['nextTick', 'setImmediate'] });
    await Promise.all([service.keepFresh(['ana']), service.sendToEngine('ana')]);
    expect(cloudflare.renew.mock.calls).toEqual([['refresh-1']]);
    expect(engine.setImageAccount).toHaveBeenLastCalledWith('ana', { accountId: ACCOUNT, token: 'access-2' });
    jest.setSystemTime(Date.now() + HOUR);
    await service.keepFresh(['ana']);
    expect(cloudflare.renew).toHaveBeenLastCalledWith('refresh-2');
  });

  it('asks for a new login when Cloudflare ended the old one, and never falls back silently', async () => {
    const { service, state, cloudflare } = setup();
    await service.finishLogin('code', await state(ana), ana);
    jest.useFakeTimers({ now: Date.now() + 2 * HOUR, doNotFake: ['nextTick', 'setImmediate'] });
    cloudflare.renew.mockRejectedValue(new LoginEnded());
    await expect(service.sendToEngine('ana')).rejects.toThrow('Connect it again');
    expect((await service.view(ana)).needsReconnect).toBe(true);
  });

  it('takes a pasted token, and forgets everything on disconnect', async () => {
    const { service, rows, engine } = setup();
    await service.saveToken(ACCOUNT, 'pasted-token-1234567890', ana);
    await service.sendToEngine('ana');
    expect(engine.setImageAccount).toHaveBeenLastCalledWith('ana', { accountId: ACCOUNT, token: 'pasted-token-1234567890' });
    await service.disconnect(ana);
    expect(rows.size).toBe(0);
    expect(engine.setImageAccount).toHaveBeenLastCalledWith('ana', null);
    expect(await service.sendToEngine('ana')).toBe(false);
  });

  it('makes no pictures for a creator until they connect Cloudflare', async () => {
    const { service } = setup();
    const refused = await service.prepare('ana', 'story-time', ana).catch((e) => e);
    expect(refused).toBeInstanceOf(ImageAccountNeeded);
    expect(refused.getResponse()).toMatchObject({ details: { problem: 'image_account' } });
    await service.saveToken(ACCOUNT, 'pasted-token-1234567890', ana);
    expect(await service.prepare('ana', 'story-time', ana)).toBe(true);
    await service.disconnect(ana);
    await expect(service.prepare('ana', 'story-time', ana)).rejects.toBeInstanceOf(ImageAccountNeeded);
  });

  it('lets admins use the app account, and code slides need none', async () => {
    const { service, engine } = setup();
    expect(await service.prepare('boss', 'story-time', boss)).toBe(false);
    expect(await service.prepare('ana', 'code-explainers', ana)).toBe(false);
    expect(engine.setImageAccount).not.toHaveBeenCalled();
    expect([(await service.view(boss)).required, (await service.view(ana)).required]).toEqual([false, true]);
  });

  it('knows every style whose pictures the engine draws itself', async () => {
    const brands = join(__dirname, '../../../engine/brands');
    const drawn = readdirSync(brands).filter((f) => /^\s+renderer: slides/m.test(readFileSync(join(brands, f), 'utf8')));
    expect((await setup().service.view(ana)).drawnBrands).toEqual(drawn.map((f) => f.replace('.yaml', '')));
  });
});

describe('CloudflareClient', () => {
  const client = new CloudflareClient({ cloudflare: { clientId: 'id', clientSecret: 's', redirectUri: 'http://localhost:5173/images', scopes: 'ai.read offline_access' } } as never);
  afterEach(() => jest.restoreAllMocks());

  it('builds the login link', () => {
    const q = new URL(client.authUrl('st')).searchParams;
    expect(Object.fromEntries(q)).toEqual({ response_type: 'code', client_id: 'id', redirect_uri: 'http://localhost:5173/images', scope: 'ai.read offline_access', state: 'st' });
  });

  it('tells an ended login from a passing failure', async () => {
    const answer = (status: number, body: object) => jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
    answer(400, { error: 'invalid_grant' });
    await expect(client.renew('r')).rejects.toBeInstanceOf(LoginEnded);
    answer(503, {});
    await expect(client.renew('r')).rejects.not.toBeInstanceOf(LoginEnded);
  });
});
