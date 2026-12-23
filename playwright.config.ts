import { defineConfig } from '@playwright/test';

const PORT = 3100;
// Its own database, filled by test/browser/prepare.ts; the vitest suite empties avlgo_test
const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://localhost:5432/avlgo_browser_test';

// Where the app puts the emails it would send, for the tests to read
export const EMAIL_OUTBOX_DIR = '.next/cache/test-emails';

export default defineConfig({
  testDir: 'test/browser',
  use: {
    baseURL: `http://localhost:${PORT}`,
    // The Chrome already installed, so nothing is downloaded
    channel: 'chrome',
    // What CI keeps when a test fails
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    // A production build, which can run beside your own `npm run dev`
    command: `npx tsx test/browser/prepare.ts && npx next build && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 10 * 60_000,
    reuseExistingServer: false,
    env: {
      TEST_DATABASE_URL,
      EMAIL_OUTBOX_DIR,
      POSTMARK_API_KEY: 'browser-tests',
      POSTMARK_FROM_EMAIL: 'hello@example.com',
      POSTMARK_BROADCAST_STREAM: 'browser-tests',
      THURSDAY_EMAIL_ENABLED: 'true',
      // The links in the emails lead back to the test server
      NEXT_PUBLIC_APP_URL: `http://localhost:${PORT}`,
      CRON_SECRET: 'browser-tests-secret',
    },
  },
});
