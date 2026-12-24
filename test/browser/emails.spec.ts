import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { TEST_OUTBOX_DIR } from '../database';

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
    found = readdirSync(TEST_OUTBOX_DIR)
      .sort()
      .map((file) => readFileSync(path.join(TEST_OUTBOX_DIR, file), 'utf8'))
      .map((text) => JSON.parse(text) as SentEmail)
      .filter((email) => email.to === address)
      .pop();
    expect(found).toBeDefined();
  }).toPass({ timeout: 10_000 });
  return found!;
}

const confirmLink = (email: SentEmail) => /http\S+&confirm=\d+/.exec(email.textBody)![0];
/** As it is at the foot of every alert email. */
const stopLink = (email: SentEmail) => confirmLink(email).replace(/confirm=\d+/, 'stop=1');

/** Type the address into the open sign-up box, then confirm from the link in the email. */
async function signUp(page: Page, address: string): Promise<SentEmail> {
  await page.getByLabel('Your email address').fill(address);
  await page.getByRole('button', { name: 'Email me', exact: true }).click();
  await expect(page.getByText('Check your email')).toBeVisible();
  const email = await emailTo(address);
  await page.goto(confirmLink(email));
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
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
  const html = await (await request.get(stopLink(email))).text();
  await page.reload();
  await expect(page.getByLabel('How often: Live Music, free')).toBeVisible();
  // Nor do the links on the page pass the private token on
  const token = new URL(stopLink(email)).searchParams.get('t')!;
  expect(html).toContain('href="/events');
  expect(html).not.toMatch(new RegExp(`href="[^"]*${token}`));
  // Without the token a link does nothing, though this browser remembers the address
  await page.goto('/emails/manage?stop=1');
  await expect(page.getByLabel('How often: Live Music, free')).toBeVisible();

  // Opening the whole link in a browser changes nothing either, until its button is pressed
  await page.goto(stopLink(email));
  await expect(page.getByText('Stop these emails?')).toBeVisible();
  await page.goto('/emails/manage');
  await expect(page.getByLabel('How often: Live Music, free')).toBeVisible();
  await page.goto(stopLink(email));
  await page.getByRole('button', { name: 'Stop these emails' }).click();
  await expect(page.getByText('These emails have stopped.')).toBeVisible();
  await page.getByRole('button', { name: 'Turn them back on' }).click();
  await expect(page.getByText('Your emails are back on.')).toBeVisible();

  await page.getByRole('button', { name: 'Forget this device' }).click();
  await expect(page.getByText('This device has forgotten your address.')).toBeVisible();
  await page.goto('/emails/manage');
  await expect(page.getByText('We can’t tell which emails are yours from here.')).toBeVisible();
  // The link in any email still opens it
  await page.goto(stopLink(email).replace('&stop=1', ''));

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

  await page.goto('/events?search=pottery&dateFilter=today');
  await page.getByRole('button', { name: 'Email me new events like these' }).click();
  await expect(page.getByText('Covers any date, not just today.')).toBeVisible();
  await expect(page.getByLabel('Your email address')).toHaveValue('event@example.com');
  await page.getByRole('button', { name: 'Email me', exact: true }).click();
  await expect(page.getByText('Done, that’s on')).toBeVisible();
  await page.getByRole('link', { name: 'See everything you get' }).click();
  await expect(page.getByText('Anything at Pack Square Park')).toBeVisible();
  await expect(page.getByText('Events matching “pottery”')).toBeVisible();
});

test('opening a confirmation link starts nothing, and what wasn’t asked for can be removed', async ({
  page,
}) => {
  await page.goto('/events?search=pottery');
  await page.getByRole('button', { name: 'Email me new events like these' }).click();
  await page.getByLabel('Your email address').fill('unsure@example.com');
  await page.getByRole('button', { name: 'Email me', exact: true }).click();
  const email = await emailTo('unsure@example.com');
  // The page says what it is; the email, which could go to a stranger, only that something was asked
  expect(email.textBody).not.toContain('pottery');
  await page.goto(confirmLink(email));
  await expect(page.getByText('Events matching “pottery”')).toBeVisible();

  await page.goto(confirmLink(email).replace(/&confirm=\d+/, ''));
  await expect(page.getByText('Not on yet')).toBeVisible();
  await page.getByRole('button', { name: 'Remove: Events matching “pottery”' }).click();
  await expect(page.getByText('Removed.')).toBeVisible();
  await expect(page.getByText('Not on yet')).toHaveCount(0);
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
    'The Thursday email: 6 things to do on Fri, Sat, and Sun',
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
