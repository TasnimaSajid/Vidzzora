import { describe, expect, it } from 'vitest';
import { headTags, llmsTxt, robotsTxt, sitemapXml } from '../../seo';
import { FAQ } from './faq';
import { pageMeta, PUBLIC_PATHS } from './pageMeta';

const SITE = 'https://vidzzora.example';

describe('pageMeta', () => {
  it('names public, private and unknown pages', () => {
    expect(pageMeta('/privacy/')).toMatchObject({ title: 'Privacy policy | Vidzzora', isPublic: true, counted: 'privacy' });
    expect(pageMeta('/projects/new').title).toBe('New video | Vidzzora');
    expect(pageMeta('/projects/4f0c')).toMatchObject({ title: 'Video | Vidzzora', isPublic: false, counted: 'app' });
    expect(pageMeta('/constructor')).toMatchObject({ counted: 'not-found', isPublic: false });
  });
});

describe('files for search engines', () => {
  it('lists the public pages and closes the private ones', () => {
    expect(sitemapXml(SITE).match(/<loc>/g)).toHaveLength(PUBLIC_PATHS.length);
    const robots = robotsTxt({ siteUrl: SITE, hidden: false });
    expect(robots).toContain(`Sitemap: ${SITE}/sitemap.xml`);
    for (const p of PUBLIC_PATHS) expect(robots).not.toContain(`Disallow: ${p}\n`);
  });

  it('keeps a staging copy out of search results', () => {
    expect(robotsTxt({ siteUrl: SITE, hidden: true })).toBe('User-agent: *\nDisallow: /\n');
    expect(headTags({ siteUrl: SITE, hidden: true })).toContain('noindex, nofollow');
    expect(headTags({ siteUrl: SITE, hidden: false })).not.toContain('noindex');
  });

  it('gives search engines the same answers as the page', () => {
    const data = /ld\+json">(.*)<\/script>/.exec(headTags({ siteUrl: SITE, hidden: false }))![1];
    expect(data).not.toContain('<');
    const faq = (JSON.parse(data) as { '@graph': { '@type': string; mainEntity?: { name: string }[] }[] })['@graph'].find((x) => x['@type'] === 'FAQPage')!;
    expect(faq.mainEntity!.map((q) => q.name)).toEqual(FAQ.map((f) => f.q));
    for (const f of FAQ) expect(llmsTxt(SITE)).toContain(f.a);
  });
});
