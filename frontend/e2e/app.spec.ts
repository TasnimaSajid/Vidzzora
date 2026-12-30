import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** The seeded test accounts (backend/src/database/seed.ts). They exist only in test and demo databases. */
const CREATOR = { email: 'sara@vidzzora.local', password: 'Creator@12345' };
const ADMIN = { email: 'admin@vidzzora.local', password: 'Admin@12345' };

const PUBLIC = ['/', '/login', '/register', '/forgot-password', '/privacy', '/terms', '/no-such-page'];
const CREATOR_PAGES = ['/dashboard', '/projects', '/projects/new', '/channels', '/schedules', '/uploads', '/voice', '/images', '/account', '/guide'];
const ADMIN_PAGES = ['/admin', '/admin/plans', '/admin/settings', '/admin/users', '/admin/presets', '/admin/audit'];

/** Skips the opening animation, so a test sees the page itself. */
const noSplash = (page: Page) => page.addInitScript(() => sessionStorage.setItem('vidzzora.splash', 'done'));

/** Every error the page has, from the moment this is called. */
function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    // An answer such as 401 or 404 is written to the console by the browser itself.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text());
  });
  page.on('response', (r) => {
    if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`);
  });
  return errors;
}

async function signIn(page: Page, who: { email: string; password: string }) {
  const res = await page.request.post('/api/auth/login', { data: who });
  expect(res.status()).toBe(200);
  const { accessToken, user } = (await res.json()) as { accessToken: string; user: { id: string } };
  await page.addInitScript(([t, id]) => {
    localStorage.setItem('vidzzora.token', t);
    localStorage.setItem(`vidzzora.cloudflare.${id}`, 'done'); // has seen the Cloudflare step
  }, [accessToken, user.id]);
}

async function opens(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator('h1, h2').first()).toBeAttached();
  await page.waitForLoadState('networkidle');
  // A page wider than the screen makes a phone zoom out or scroll sideways.
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(extra, `${path} is ${extra}px wider than the screen`).toBeLessThanOrEqual(1);
}

/** Only what keeps people out: "serious" and "critical" in the axe rules, with contrast listed apart: SHOW_CONTRAST=1 prints it. */
async function barriers(page: Page): Promise<string[]> {
  if (process.env.SHOW_CONTRAST) {
    const faint = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
    for (const n of faint.violations.flatMap((v) => v.nodes)) {
      const d = n.any[0]?.data as { contrastRatio?: number; expectedContrastRatio?: string } | undefined;
      console.log(`CONTRAST ${new URL(page.url()).pathname} ${d?.contrastRatio} of ${d?.expectedContrastRatio} ${n.target.join(' ')}`);
    }
  }
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).disableRules(['color-contrast']).analyze();
  return violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' ; ')}`);
}

test.beforeEach(({ page }) => noSplash(page));

for (const path of PUBLIC) {
  test(`${path} works for a visitor`, async ({ page }) => {
    const errors = errorsOf(page);
    await opens(page, path);
    expect(await barriers(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
}

for (const [who, account, paths] of [['creator', CREATOR, CREATOR_PAGES], ['admin', ADMIN, ADMIN_PAGES]] as const) {
  test(`every page works for a ${who}`, async ({ page }) => {
    test.setTimeout(120_000);
    const errors = errorsOf(page);
    await signIn(page, account);
    const found: string[] = [];
    for (const path of paths) {
      await opens(page, path);
      expect(new URL(page.url()).pathname).toBe(path);
      found.push(...(await barriers(page)).map((b) => `${path} ${b}`));
    }
    expect(found).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('a new person can sign up and start a video', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel(/name/i).first().fill('Test Person');
  await page.getByLabel(/email/i).first().fill(`person-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`);
  for (const field of await page.locator('input[type="password"]').all()) await field.fill('Correct-horse-9');
  await page.locator('form button[type="submit"]').first().click();
  // New people connect Cloudflare first, or leave it for later.
  await expect(page).toHaveURL(/\/images$/);
  await page.getByRole('button', { name: 'Do this later' }).click();
  await expect(page).toHaveURL(/\/(dashboard|projects\/new)/);
});

test('a visitor is sent to the login page and wrong passwords are explained', async ({ page }) => {
  await page.goto('/projects');
  await expect(page).toHaveURL(/\/login$/);
  await page.locator('input[type="email"]').fill('nobody@test.local');
  await page.locator('input[type="password"]').fill('Wrong-password-1');
  await page.locator('form button[type="submit"]').first().click();
  await expect(page.getByRole('alert').first()).toBeVisible();
});

test('a page that breaks says so and reports it', async ({ page }) => {
  await signIn(page, CREATOR);
  const report = page.waitForRequest((r) => r.url().endsWith('/api/browser-errors'));
  // An answer in a shape the page does not expect.
  await page.route('**/api/projects?*', (r) => r.fulfill({ json: { items: [null], total: 1, page: 1, limit: 12 } }));
  await page.goto('/projects?secret=abc');
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  expect((await report).postData()).not.toContain('abc');
});

test('on slow internet the login page is usable within ten seconds', async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  // About what Chrome calls "Fast 3G".
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1_600_000 / 8, uploadThroughput: 750_000 / 8 });
  const started = Date.now();
  await page.goto('/login', { waitUntil: 'commit' });
  await expect(page.locator('form button[type="submit"]').first()).toBeEnabled({ timeout: 20_000 });
  expect(Date.now() - started).toBeLessThan(10_000);
});

test('without internet the app says so instead of showing nothing', async ({ page }) => {
  await signIn(page, CREATOR);
  await page.goto('/projects');
  await expect(page.locator('h1').first()).toBeVisible();
  await page.route('**/api/**', (r) => r.abort());
  await page.locator('a[href="/channels"]').first().evaluate((a: HTMLElement) => a.click());
  await expect(page.getByText('Cannot reach Vidzzora').first()).toBeVisible();
});

test('search engines and link previews get what they need', async ({ request, page }) => {
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain('Sitemap: ');
  expect(robots).toContain('Disallow: /admin');
  expect(await (await request.get('/sitemap.xml')).text()).toContain('/privacy</loc>');
  const html = await (await request.get('/')).text();
  const data = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)![1]) as { '@graph': { '@type': string }[] };
  expect(data['@graph'].map((x) => x['@type'])).toContain('FAQPage');
  const picture = await request.get(new URL(/property="og:image" content="([^"]+)"/.exec(html)![1]).pathname);
  expect(picture.headers()['content-type']).toBe('image/jpeg');
  await page.goto('/privacy');
  await expect(page).toHaveTitle('Privacy policy | Vidzzora');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/privacy$/);
  await page.goto('/no-such-page');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
});
