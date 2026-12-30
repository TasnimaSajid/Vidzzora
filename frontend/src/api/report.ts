/** Tells the server about broken pages and counts visits. Says nothing about who the visitor is, and never disturbs the page. */
import type { PageMeta } from '../brand/pageMeta';

const BASE = import.meta.env.VITE_API_URL ?? '/api';
const MAX_ERRORS = 5;

function send(path: string, body: object) {
  // keepalive: it still arrives when the visitor is leaving the page.
  void fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true }).catch(() => undefined);
}

/** Addresses in an error can hold a picture token or a password link: everything after ? or # is cut off. */
export const withoutSecrets = (s: string) => s.replace(/[?#][^\s)'":]*/g, '');

const seen = new Set<string>();

export function reportError(error: unknown) {
  const e = error instanceof Error ? error : new Error(String(error));
  const message = withoutSecrets(`${e.name}: ${e.message}`).slice(0, 500);
  // An error in a loop is one problem, not a thousand.
  if (seen.has(message) || seen.size >= MAX_ERRORS) return;
  seen.add(message);
  send('/browser-errors', { message, stack: withoutSecrets(e.stack ?? '').slice(0, 3000), page: location.pathname.slice(0, 200) });
}

export function watchForErrors() {
  window.addEventListener('error', (ev) => {
    // Without an error object it comes from a browser extension or another site's script.
    if (ev.error) reportError(ev.error);
  });
  window.addEventListener('unhandledrejection', (ev) => {
    if (ev.reason instanceof Error && ev.reason.name !== 'AbortError') reportError(ev.reason);
  });
}

let first = true;
let last = '';

/** Browsers with "do not track" or Global Privacy Control switched on are not counted. */
const wantsNoCount = () => navigator.doNotTrack === '1' || (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true;

/** Counts one visit. The first page of a visit also says how long its main content took to appear. */
export function countVisit(page: PageMeta['counted']) {
  if (!import.meta.env.PROD || page === last || wantsNoCount()) return;
  last = page;
  if (!first) return send('/visits', { page });
  first = false;
  let loadMs: number | undefined;
  try {
    new PerformanceObserver((list) => {
      loadMs = Math.round(list.getEntries().at(-1)?.startTime ?? 0);
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch {
    /* a browser that does not measure this */
  }
  let sent = false;
  const done = () => {
    if (sent) return;
    sent = true;
    send('/visits', { page, ...(loadMs === undefined ? {} : { loadMs }) });
  };
  window.setTimeout(done, 8000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && done());
}
