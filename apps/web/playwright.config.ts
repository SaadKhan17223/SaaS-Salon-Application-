import { defineConfig } from '@playwright/test';

/** Needs the API and web servers running, with the API log at E2E_API_LOG (see docs/TESTING.md). */
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 90_000,
  use: {
    baseURL: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
    locale: 'en-GB',
    timezoneId: 'America/New_York', // Deliberately not the salon's zone.
    screenshot: 'only-on-failure',
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
});
