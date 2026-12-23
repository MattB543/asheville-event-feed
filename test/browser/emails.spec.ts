import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { EMAIL_OUTBOX_DIR } from '../../playwright.config';

interface SentEmail {
  to: string;
  subject: string;
  textBody: string;
  stream: string;
  headers?: Record<string, string>;
}

/** The latest email the app wrote for this address, in place of sending it. */
async function emailTo(address: string): Promise<SentEmail> {
  let found: SentEmail | undefined;
  await expect(() => {
    found = readdirSync(EMAIL_OUTBOX_DIR)
      .sort()
      .map((file) => readFileSync(path.join(EMAIL_OUTBOX_DIR, file), 'utf8'))
      .map((text) => JSON.parse(text) as SentEmail)
      .filter((email) => email.to === address)
      .pop();
    expect(found).toBeDefined();
  }).toPass({ timeout: 10_000 });
  return found!;
}

const link = (email: SentEmail, action: 'confirm' | 'stop') =>
  new RegExp(`http\\S+&${action}=1`).exec(email.textBody)![0];

/** Type the address into the open sign-up box, then tap the link in the email. */
async function signUp(page: Page, address: string): Promise<SentEmail> {
  await page.getByLabel('Your email address').fill(address);
  await page.getByRole('button', { name: 'Email me', exact: true }).click();
  await expect(page.getByText('Check your email')).toBeVisible();
  const email = await emailTo(address);
  await page.goto(link(email, 'confirm'));
  await expect(page.getByText('You’re all set')).toBeVisible();
  // The private token doesn't stay in the address bar
  await expect(page).toHaveURL(/\/emails\/manage$/);
  return email;
}

test('a filtered feed becomes an alert, which can be changed, stopped and deleted', async ({
  page,
  request,
}) => {
  await page.goto('/events');
  await expect(page.getByRole('button', { name: 'Email me new events like these' })).toHaveCount(0);
  await page.goto('/events?tagsInclude=Live%20Music&priceFilter=free');
  await page.getByRole('button', { name: 'Email me new events like these' }).click();
  await expect(page.getByText('Live Music, free')).toBeVisible();
  const email = await signUp(page, 'feed@example.com');
  expect(email.stream).toBe('outbound');

  await page.getByLabel('How often: Live Music, free').selectOption('daily');
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('How often: Live Music, free')).toHaveValue('daily');

  // Fetching the links, as a mail scanner does, changes nothing
  await request.get(link(email, 'confirm').replace('confirm', 'stop'));
  await page.reload();
  await expect(page.getByLabel('How often: Live Music, free')).toBeVisible();

  await page.goto(link(email, 'confirm').replace('confirm', 'stop'));
  await expect(page.getByText('You’re unsubscribed.')).toBeVisible();
  await page.getByRole('button', { name: 'Turn them back on' }).click();
  await expect(page.getByText('Your emails are back on.')).toBeVisible();

  await page.getByRole('button', { name: 'Delete my address' }).click();
  await page.getByRole('button', { name: 'Delete it' }).click();
  await expect(page.getByText('Your address and your alerts are deleted.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('We can’t tell which emails are yours from here.')).toBeVisible();
});

test('an event page offers its venue, and a second alert needs no second email', async ({
  page,
}) => {
  await page.goto('/events/sample-yoga-in-the-park-2026-01-01-b0b0b0');
  await page.getByRole('button', { name: /^Email me when Pack Square Park adds/ }).click();
  await signUp(page, 'event@example.com');

  await page.goto('/events?search=pottery');
  await page.getByRole('button', { name: 'Email me new events like these' }).click();
  await expect(page.getByLabel('Your email address')).toHaveValue('event@example.com');
  await page.getByRole('button', { name: 'Email me', exact: true }).click();
  await expect(page.getByText('Done, that’s on')).toBeVisible();
  await page.getByRole('link', { name: 'See everything you get' }).click();
  await expect(page.getByText('Anything at Pack Square Park')).toBeVisible();
  await expect(page.getByText('Events matching “pottery”')).toBeVisible();
});

test('/emails sets up several at once', async ({ page }) => {
  await page.goto('/events');
  await page.getByRole('link', { name: 'Get new events by email' }).click();
  await expect(page).toHaveURL(/\/emails$/);
  await page.getByLabel('The Thursday email').check();
  await page.getByRole('button', { name: 'Trivia' }).click();
  await page.getByRole('button', { name: 'Comedy' }).click();
  await page.getByLabel('Words', { exact: true }).fill('contra dance, banjo');
  await signUp(page, 'emails@example.com');
  for (const label of [
    'The Thursday email: five things for the weekend',
    'Comedy or Trivia',
    'Events matching “contra dance”',
    'Events matching “banjo”',
  ]) {
    await expect(page.getByText(label)).toBeVisible();
  }
});

test('the Top 30 bell takes an address, not an account', async ({ page }) => {
  await page.goto('/events/top30');
  await page.getByRole('button', { name: 'Email Alerts' }).click();
  await expect(page.getByRole('button', { name: 'Create Account' })).toHaveCount(0);
  await signUp(page, 'top30@example.com');
  await expect(page.getByText('The weekly Top 30')).toBeVisible();
});
