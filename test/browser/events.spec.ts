import { expect, test, type Page } from '@playwright/test';

// Cards carry hidden copies of the title for other layouts, so match the visible link
const eventLink = (page: Page, title: string) =>
  page.getByRole('link', { name: title }).filter({ visible: true }).first();

// The feed itself, not the plain list that stands in for it until the app starts
const feedReady = (page: Page) =>
  expect(page.getByPlaceholder('Search events...').first()).toBeVisible();

test('the events feed lists upcoming events', async ({ page }) => {
  await page.goto('/events');
  await expect(eventLink(page, 'Sample Bluegrass Jam')).toBeVisible();
  await expect(eventLink(page, 'Sample Pottery Class')).toBeVisible();
});

test('searching narrows the feed', async ({ page }) => {
  await page.goto('/events');
  // Search runs on Enter, not as you type
  const search = page.getByPlaceholder('Search events...');
  await search.fill('pottery');
  await search.press('Enter');
  await expect(eventLink(page, 'Sample Pottery Class')).toBeVisible();
  await expect(eventLink(page, 'Sample Bluegrass Jam')).toBeHidden();
});

test('an event opens in the preview, and its own page loads', async ({ page }) => {
  await page.goto('/events');
  await feedReady(page);
  const link = eventLink(page, 'Sample Yoga in the Park');
  const href = await link.getAttribute('href');
  await link.click();
  await expect(page.getByRole('button', { name: 'Back' })).toBeVisible();

  await page.goto(href!);
  await expect(page.getByRole('heading', { name: 'Sample Yoga in the Park' })).toBeVisible();
});

test('a hidden event stays off the feed and its page is not found', async ({ page }) => {
  // The page is found by the id at the end of its URL; the visible event is the control
  await page.goto('/events/sample-yoga-in-the-park-2026-01-01-b0b0b0');
  await expect(page.getByRole('heading', { name: 'Sample Yoga in the Park' })).toBeVisible();

  // The page streams, so it answers 200 with a noindex tag rather than a 404 status
  await page.goto('/events/sample-hidden-event-2026-01-01-a0a0a0');
  await expect(page.getByRole('heading', { name: 'Event Not Found' })).toBeVisible();
  await expect(page.getByText('Sample Hidden Event')).toHaveCount(0);

  await page.goto('/events');
  await expect(eventLink(page, 'Sample Yoga in the Park')).toBeVisible();
  await expect(page.getByText('Sample Hidden Event')).toHaveCount(0);
});

test('an upcoming event page leads to both lists, and its preview stays as it was', async ({
  page,
}) => {
  await page.goto('/events/sample-yoga-in-the-park-2026-01-01-b0b0b0');
  await expect(page.getByRole('button', { name: 'Calendar' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'More events around Asheville' })).toBeVisible();
  await page.getByRole('link', { name: 'All Asheville events', exact: true }).click();
  await expect(page).toHaveURL(/\/events$/);
  await feedReady(page);

  await eventLink(page, 'Sample Yoga in the Park').click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Calendar' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'More events around Asheville' })).toHaveCount(0);
});

test('a past event page says so and suggests what is coming up', async ({ page }) => {
  await page.goto('/events/sample-past-concert-2026-01-01-c0c0c0');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sample Past Concert');
  await expect(page.getByText('That date has passed.')).toBeVisible();
  await expect(page.getByText('#1 in the next 30 days')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Calendar' })).toHaveCount(0);
  await page.getByRole('link', { name: 'See the Top 30' }).click();
  await expect(page).toHaveURL(/\/events\/top30$/);
});

test('the lists are in the HTML, for readers that run no scripts', async ({ request }) => {
  for (const [path, event, heading] of [
    ['/events', 'sample-bluegrass-jam', 'Asheville events'],
    ['/events/top30', 'sample-bluegrass-jam', 'Top 30 events in the next 30 days'],
    ['/events/this-weekend', 'sample-sunday-supper', 'Things to do in Asheville this weekend'],
  ]) {
    const html = await (await request.get(path)).text();
    expect(html).toMatch(new RegExp(`<a[^>]* href="/events/${event}-`));
    expect(html).toMatch(new RegExp(`<h1[^>]*>${heading}`));
    expect(html).toContain(`<link rel="canonical" href="https://www.avlgo.com${path}"/>`);
  }
});

test("Top 30's old address leads to its page, with the link's other parameters", async ({ page }) => {
  await page.goto('/events?tab=top30&search=bluegrass');
  await expect(page).toHaveURL(/\/events\/top30\?.*search=bluegrass/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Top 30 events in the next 30 days'
  );
  await expect(eventLink(page, 'Sample Bluegrass Jam')).toBeVisible();
  await expect(eventLink(page, 'Sample Pottery Class')).toHaveCount(0);
});

test('a filtered link never shows the unfiltered list while the app loads', async ({ page }) => {
  // Without the app's scripts, the page stays as it is before they start
  await page.route('**/_next/static/**/*.js', (route) => route.abort());
  await page.goto('/events');
  await expect(eventLink(page, 'Sample Bluegrass Jam')).toBeVisible();
  await page.goto('/events?search=pottery');
  await expect(page.locator('.feed-skeleton')).toBeVisible();
  await expect(eventLink(page, 'Sample Bluegrass Jam')).toBeHidden();

  // Nor to someone with filters saved in the browser
  await page.goto('/events/top30');
  await expect(eventLink(page, 'Sample Bluegrass Jam')).toBeVisible();
  await page.evaluate(() => localStorage.setItem('blockedKeywords', '["bluegrass"]'));
  await page.reload();
  await expect(page.locator('.feed-skeleton')).toBeVisible();
  await expect(eventLink(page, 'Sample Bluegrass Jam')).toBeHidden();
});
