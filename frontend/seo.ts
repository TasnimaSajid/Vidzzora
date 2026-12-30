import type { Plugin } from 'vite';
import { FAQ } from './src/brand/faq.ts';
import { HOME_DESCRIPTION, HOME_TITLE, PUBLIC_PATHS } from './src/brand/pageMeta.ts';

export interface SeoOptions {
  /** The site's own address, such as https://vidzzora.com. Without it there is no sitemap, because one needs full addresses. */
  siteUrl: string;
  /** A test copy of the site (staging) stays out of search results. */
  hidden: boolean;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function robotsTxt({ siteUrl, hidden }: SeoOptions): string {
  if (hidden) return 'User-agent: *\nDisallow: /\n';
  // Pages behind the login have nothing to index. The API is left out too, except the pictures of the styles.
  const closed = ['/api/', '/admin', '/dashboard', '/projects', '/channels', '/schedules', '/uploads', '/voice', '/images', '/account', '/guide', '/reset-password', '/confirm-email'];
  return ['User-agent: *', ...closed.map((p) => `Disallow: ${p}`), 'Allow: /', ...(siteUrl ? ['', `Sitemap: ${siteUrl}/sitemap.xml`] : []), ''].join('\n');
}

export function sitemapXml(siteUrl: string): string {
  const urls = PUBLIC_PATHS.map((p) => `  <url><loc>${escape(siteUrl + p)}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

/** A short plain summary for AI assistants: https://llmstxt.org */
export function llmsTxt(siteUrl: string): string {
  return [
    '# Vidzzora',
    '',
    `> ${HOME_DESCRIPTION}`,
    '',
    '## Questions and answers',
    '',
    ...FAQ.map((f) => `- **${f.q}** ${f.a}`),
    '',
    '## Pages',
    '',
    `- [Home](${siteUrl}/)`,
    `- [Create an account](${siteUrl}/register)`,
    `- [Privacy policy](${siteUrl}/privacy)`,
    `- [Terms of service](${siteUrl}/terms)`,
    '',
  ].join('\n');
}

/** Facts about the site in the form search engines read: https://schema.org */
export function structuredData(siteUrl: string): object {
  const home = `${siteUrl}/`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', '@id': `${home}#organization`, name: 'Vidzzora', url: home, logo: `${siteUrl}/icon-512.png` },
      { '@type': 'WebSite', '@id': `${home}#website`, name: 'Vidzzora', url: home, publisher: { '@id': `${home}#organization` } },
      {
        '@type': 'WebApplication',
        name: 'Vidzzora',
        url: home,
        description: HOME_DESCRIPTION,
        applicationCategory: 'MultimediaApplication',
        operatingSystem: 'Any, in a web browser',
        image: `${siteUrl}/og.jpg`,
        publisher: { '@id': `${home}#organization` },
      },
      { '@type': 'FAQPage', mainEntity: FAQ.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) },
    ],
  };
}

export function headTags({ siteUrl, hidden }: SeoOptions): string {
  const tags: [string, string, string][] = [
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', 'Vidzzora'],
    ['property', 'og:title', HOME_TITLE],
    ['property', 'og:description', HOME_DESCRIPTION],
    ['property', 'og:image', `${siteUrl}/og.jpg`],
    ['property', 'og:image:width', '1200'],
    ['property', 'og:image:height', '630'],
    ['property', 'og:image:alt', 'A flowering valley in spring with the Vidzzora mark'],
    ['name', 'twitter:card', 'summary_large_image'],
  ];
  if (siteUrl) tags.push(['property', 'og:url', `${siteUrl}/`]);
  if (hidden) tags.push(['name', 'robots', 'noindex, nofollow']);
  // "<" is written as an escape, so no text in the data can close the script tag.
  const data = JSON.stringify(structuredData(siteUrl)).replace(/</g, '\\u003c');
  return [...tags.map(([kind, name, value]) => `<meta ${kind}="${name}" content="${escape(value)}" />`), `<script type="application/ld+json">${data}</script>`].map((t) => `    ${t}`).join('\n');
}

/** Adds the sharing and search tags to index.html, and writes robots.txt, sitemap.xml and llms.txt. */
export function seo(options: SeoOptions): Plugin {
  const o = { ...options, siteUrl: options.siteUrl.replace(/\/+$/, '') };
  return {
    name: 'seo',
    apply: 'build',
    transformIndexHtml: (html) => html.replace(/<title>[^<]*<\/title>/, `<title>${escape(HOME_TITLE)}</title>\n${headTags(o)}`),
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robotsTxt(o) });
      if (!o.siteUrl || o.hidden) return;
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemapXml(o.siteUrl) });
      this.emitFile({ type: 'asset', fileName: 'llms.txt', source: llmsTxt(o.siteUrl) });
    },
  };
}
