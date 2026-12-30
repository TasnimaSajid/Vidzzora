import { defineConfig, devices } from '@playwright/test';

// Run it with "node scripts/test-app.mjs browser", which starts the app on a throwaway database first.
// On a computer the installed Edge is used, so no browser has to be downloaded. CI installs its own.
const browser = process.env.CI ? {} : { channel: 'msedge' };

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'node_modules/.cache/browser-tests',
  timeout: 45_000,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  reporter: 'list',
  use: { baseURL: process.env.BASE_URL ?? 'http://localhost:5273', ...browser },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'], ...browser } },
    { name: 'tablet', use: { ...devices['Galaxy Tab S9'], ...browser } },
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
  ],
});
