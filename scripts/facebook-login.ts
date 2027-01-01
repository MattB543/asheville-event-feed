/** Sign in directly in the browser used by the local event job. */
import { chromium } from 'patchright';
import { facebookProfileDir } from '../lib/scrapers/facebook-profile';

async function main() {
  const context = await chromium.launchPersistentContext(facebookProfileDir, {
    channel: 'chrome',
    headless: false,
    viewport: null,
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    const closed = context.waitForEvent('close', { timeout: 0 });
    await page.goto('https://www.facebook.com/login/', { waitUntil: 'domcontentloaded' });
    console.log('Sign in to Facebook, complete any verification, then close this Chrome window.');
    await closed;
    console.log('Browser closed. Run npm run scrape:facebook to verify the session.');
  } finally {
    await context.close();
  }
}

main().catch((error) => {
  console.error('Facebook login browser failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
