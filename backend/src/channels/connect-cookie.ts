/**
 * Ties a Google sign-in to the browser that started it. Without this, someone could send
 * another person their own sign-in link and get that person's channel added to their account.
 */
export const CONNECT_COOKIE = 'vidzzora_yt_connect';
export const CONNECT_COOKIE_PATH = '/api/channels/youtube';

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}
