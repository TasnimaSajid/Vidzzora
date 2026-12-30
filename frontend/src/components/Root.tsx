import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router';
import { countVisit } from '../api/report';
import { pageMeta } from '../brand/pageMeta';

function setTag(selector: string, make: () => HTMLElement, attribute: string, value: string | null) {
  const found = document.head.querySelector(selector);
  if (value === null) return found?.remove();
  const el = found ?? document.head.appendChild(make());
  el.setAttribute(attribute, value);
}
const tag = (name: string, attributes: Record<string, string>) => () => Object.assign(document.createElement(name), attributes);

/** Around every page. Draws nothing: it names the page for the browser tab and search engines, and counts the visit. */
export function Root() {
  const { pathname } = useLocation();
  useEffect(() => {
    const meta = pageMeta(pathname);
    document.title = meta.title;
    if (meta.description) setTag('meta[name="description"]', tag('meta', { name: 'description' }), 'content', meta.description);
    setTag('link[rel="canonical"]', tag('link', { rel: 'canonical' }), 'href', meta.isPublic ? location.origin + pathname : null);
    // A staging build says noindex for the whole site, and that one stays.
    setTag('meta[name="robots"][data-page]', () => { const m = document.createElement('meta'); m.name = 'robots'; m.dataset.page = ''; return m; }, 'content', meta.isPublic ? null : 'noindex');
    countVisit(meta.counted);
  }, [pathname]);
  return <Outlet />;
}
