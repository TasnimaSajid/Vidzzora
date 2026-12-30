import { createHash } from 'node:crypto';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { seo } from './seo.ts';

/**
 * Built pages may only run Vidzzora's own scripts and talk to its own server, so injected code has nothing to
 * run with. Left out while developing, where Vite adds scripts of its own.
 * If the API lives on another address (VITE_API_URL), that address is allowed too.
 */
function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
        const url = process.env.VITE_API_URL ?? '';
        const api = /^https?:/.test(url) ? ` ${new URL(url).origin}` : '';
        const policy = [
          "default-src 'self'",
          `script-src 'self' ${inline.join(' ')}`,
          "style-src 'self' 'unsafe-inline'",
          "font-src 'self' data: https://assets.21st.dev",
          `img-src 'self' data: blob:${api}`,
          `media-src 'self' data: blob:${api}`,
          `connect-src 'self'${api}`,
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join('; ');
        return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />\n    <meta name="referrer" content="strict-origin-when-cross-origin" />`);
      },
    },
  };
}

// In development the API runs on :3000; /api calls are proxied so the browser sees one origin.
export default defineConfig({
  // VITE_SITE_URL: the live address, for the sitemap and sharing links. VITE_HIDDEN=1: a test copy that search engines skip.
  plugins: [react(), seo({ siteUrl: process.env.VITE_SITE_URL ?? '', hidden: process.env.VITE_HIDDEN === '1' }), contentSecurityPolicy()],
  server: {
    port: 5173,
    proxy: { '/api': process.env.API_ADDRESS ?? 'http://127.0.0.1:3000' },
  },
});
