import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, mediaUrl, setUnauthorizedHandler } from './client';
import { explain, friendlyText, isTechnical } from './problems';
import { reportError, withoutSecrets } from './report';

const answer = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  const saved = new Map([['vidzzora.token', 'my-token']]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
  vi.stubGlobal('fetch', fetchMock.mockReset());
});
afterEach(() => vi.unstubAllGlobals());

describe('api', () => {
  it('sends the login and leaves empty filters out of the address', async () => {
    fetchMock.mockResolvedValue(answer(200, { ok: true }));
    await api('/projects', { query: { search: 'a b', status: '', page: 1, format: undefined } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/projects?search=a+b&page=1');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer my-token' });
  });

  it('logs out on 401, but not for a wrong password', async () => {
    const out = vi.fn();
    setUnauthorizedHandler(out);
    fetchMock.mockImplementation(async () => answer(401, { message: 'no' }));
    await expect(api('/auth/login', { method: 'POST', body: {} })).rejects.toMatchObject({ status: 401 });
    expect(out).not.toHaveBeenCalled();
    await expect(api('/projects')).rejects.toBeInstanceOf(ApiError);
    expect(out).toHaveBeenCalledTimes(1);
  });

  it('opens the admin page as a whole page when the Cloudflare login is needed, but does not keep reloading', async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) });
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { pathname: '/admin/users', search: '?q=a', assign } });
    fetchMock.mockImplementation(async () => ({ type: 'opaqueredirect', status: 0, ok: false }) as Response);
    await expect(api('/admin/users')).rejects.toMatchObject({ status: 403, message: expect.stringContaining('Cloudflare sign-in') });
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
    expect(assign).toHaveBeenCalledWith('/admin/users?q=a');
    await expect(api('/admin/plans')).rejects.toBeInstanceOf(ApiError);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it('says that slow work carries on when Cloudflare stops waiting', async () => {
    fetchMock.mockResolvedValue(new Response('<html>', { status: 524 }));
    await expect(api('/projects/p1/generate-script', { method: 'POST' })).rejects.toMatchObject({ status: 524, message: expect.stringContaining('in the background') });
  });

  it('turns no connection, and an answer that is not JSON, into a plain error', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(api('/x')).rejects.toMatchObject({ status: 0 });
    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 502 }));
    await expect(api('/x')).rejects.toMatchObject({ status: 502, message: 'Request failed (502).' });
  });

  it('makes picture links safe to put in an address', () => {
    expect(mediaUrl('p1', 'scene/2', 'a+b/c', { w: 640, v: undefined })).toBe('/api/projects/p1/media/scene/2?t=a%2Bb%2Fc&w=640');
  });
});

describe('explain', () => {
  it('knows the limits, busy services and a lost connection', () => {
    const kind = (e: ApiError) => explain(e).kind;
    expect(kind(new ApiError(503, 'x', { problem: 'script_limit', retryAfterSec: 300 }))).toBe('script_limit');
    expect(kind(new ApiError(503, 'x', { problem: 'script_busy' }))).toBe('script_busy');
    expect(kind(new ApiError(0, 'Cannot reach the server.'))).toBe('offline');
    expect(kind(new ApiError(404, 'Project not found.'))).toBe('not_found');
    const day = explain('Paused: You have used your 40 pictures for today. Trying again at 2026-12-26 00:10 UTC.');
    expect(day).toMatchObject({ kind: 'image_limit', dailyPictures: 40 });
    expect(day.resetsAt?.toISOString()).toBe('2026-12-26T00:10:00.000Z');
  });

  it('asks for a Cloudflare account in place of an error', () => {
    const first = "Connect your free Cloudflare account on the Images page first. Your videos' pictures are made with it.";
    expect(explain(new ApiError(409, first, { problem: 'image_account' }))).toMatchObject({ kind: 'image_account', title: 'Connect your free Cloudflare account first' });
    expect(explain('Your Cloudflare login has ended. Connect it again on the Images page.')).toMatchObject({ kind: 'image_account', title: 'Connect Cloudflare again' });
    expect(explain('your Cloudflare account is not connected any more. Connect it on the Images page').kind).toBe('image_account');
  });

  it('never shows a stack trace or a file path', () => {
    for (const raw of ['Traceback (most recent call last)', 'ENOENT: C:\\Users\\x\\file', 'KeyError at /app/src/x.py']) {
      expect(isTechnical(raw)).toBe(true);
      expect(friendlyText(new ApiError(500, raw))).not.toContain(raw);
    }
  });

  it('lists what is wrong with a form', () => {
    expect(friendlyText(new ApiError(400, 'Validation failed.', ['title is too short']))).toContain('title is too short');
  });
});

describe('reportError', () => {
  it('cuts tokens out of addresses', () => {
    expect(withoutSecrets('at https://x.y/reset-password#abc123 and (/media/video?t=secret:3:4)')).toBe('at https://x.y/reset-password and (/media/video:3:4)');
  });

  it('sends the same error once', () => {
    vi.stubGlobal('location', { pathname: '/projects' });
    fetchMock.mockResolvedValue(answer(204));
    reportError(new Error('broken'));
    reportError(new Error('broken'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ message: 'Error: broken', page: '/projects' });
  });
});
