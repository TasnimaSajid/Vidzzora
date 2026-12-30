/** Thin fetch wrapper: adds the token, parses JSON and turns error bodies into ApiError. */
const BASE = import.meta.env.VITE_API_URL ?? '/api';
const TOKEN_KEY = 'vidzzora.token';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }

  /** Field-level messages from the backend's ValidationPipe, if any. */
  get fieldErrors(): string[] {
    return Array.isArray(this.details) ? this.details.filter((d): d is string => typeof d === 'string') : [];
  }
}

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

let onUnauthorized: (() => void) | null = null;
/** AuthContext registers this so a 401 anywhere logs the user out. */
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

const GATE_KEY = 'vidzzora.gate';
const GATE_PAUSE_MS = 15_000;

/**
 * On the live site, Cloudflare Access stands in front of /admin and /api/admin. Without its
 * sign-in it answers an API call with a redirect to its own login page, which a script cannot follow. Opening the
 * admin page as a whole page shows that login, and brings the admin back here afterwards.
 */
function passGate(): never {
  const last = Number(sessionStorage.getItem(GATE_KEY) ?? 0);
  // Once per pause, so a wrong Access setting shows a message and not a page that reloads forever.
  if (Date.now() - last > GATE_PAUSE_MS) {
    sessionStorage.setItem(GATE_KEY, String(Date.now()));
    const { pathname, search } = window.location;
    window.location.assign(pathname.startsWith('/admin') ? pathname + search : '/admin');
  }
  throw new ApiError(403, 'The admin pages need your Cloudflare sign-in. Reload this page to sign in.');
}

export async function api<T>(path: string, options: { method?: string; body?: unknown; query?: Record<string, unknown> } = {}): Promise<T> {
  const qs = options.query
    ? '?' +
      new URLSearchParams(
        Object.entries(options.query)
          .filter(([, v]) => v !== undefined && v !== null && v !== '')
          .map(([k, v]) => [k, String(v)]),
      ).toString()
    : '';
  const token = tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}${qs === '?' ? '' : qs}`, {
      method: options.method ?? 'GET',
      headers: {
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      // The API itself never redirects, so a redirect here can only be the Cloudflare login (passGate).
      ...(path.startsWith('/admin') ? { redirect: 'manual' as const } : {}),
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check that the API is running.');
  }
  if (res.type === 'opaqueredirect') passGate();
  if (path.startsWith('/admin')) sessionStorage.removeItem(GATE_KEY);
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  // Cloudflare stops waiting after about two minutes. The server does not stop working.
  if (res.status === 524) throw new ApiError(524, 'This takes longer than usual and carries on in the background. Reload the page in a minute or two.');
  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith('/auth/login')) onUnauthorized?.();
    throw new ApiError(res.status, data?.message ?? `Request failed (${res.status}).`, data?.details);
  }
  return data as T;
}

/** Sends files (audio recordings) as a form, with the login header. */
export async function apiUpload<T>(path: string, form: FormData, method = 'POST'): Promise<T> {
  const token = tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check that the API is running.');
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized?.();
    throw new ApiError(res.status, data?.message ?? `Request failed (${res.status}).`, data?.details);
  }
  return data as T;
}

/** Fetches a file that only this user may have, with the login header. */
export async function apiBlob(path: string): Promise<Blob> {
  const token = tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check that the API is running.');
  }
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized?.();
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.message ?? `Request failed (${res.status}).`);
  }
  return res.blob();
}

/** A built-in narrator's short sample, for an <audio> tag. */
export const narratorSampleUrl = (voiceId: string) => `${BASE}/voice/narrators/${encodeURIComponent(voiceId)}/sample`;

/** A style's uploaded cover picture. The version makes browsers fetch a new one. */
export const styleCoverUrl = (presetId: string, version: number) => `${BASE}/presets/${presetId}/cover?v=${version}`;

/** Link for an <img> or <video> tag. The media token stands in for the login header. */
export function mediaUrl(projectId: string, path: string, token: string, params: Record<string, string | number | undefined> = {}): string {
  const q = new URLSearchParams({ t: token });
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) q.set(k, String(v));
  return `${BASE}/projects/${projectId}/media/${path}?${q}`;
}
