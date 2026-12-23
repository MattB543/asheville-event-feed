import { expect, test, type Page } from '@playwright/test';

const graph = async (page: Page) => {
  const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
  return blocks.flatMap((text) => (JSON.parse(text) as { '@graph'?: object[] })['@graph'] ?? []);
};

test('a group page leads with its next event, then to other groups and the event lists', async ({
  page,
}) => {
  await page.goto('/groups/sample-bluegrass-pickers');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sample Bluegrass Pickers');
  await expect(page.getByRole('link', { name: /Next event Sample Bluegrass Jam/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Visit their website' })).toHaveAttribute(
    'href',
    'https://example.com/pickers'
  );
  // The Top 30 picks leave out the event the page already leads with
  const picks = page.getByRole('region', { name: 'What’s on around Asheville' });
  await expect(picks.getByText('Sample Pottery Class')).toBeVisible();
  await expect(picks.getByText('Sample Bluegrass Jam')).toHaveCount(0);

  await page.getByRole('link', { name: 'Top 30 events', exact: true }).click();
  await expect(page).toHaveURL(/\/events\/top30$/);
  await page.goBack();
  await page.getByRole('link', { name: /^Sample Fiddle Circle Old-time/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sample Fiddle Circle');
});

test('a group with nothing coming up says so and suggests one that is meeting', async ({
  page,
}) => {
  await page.goto('/groups/sample-fiddle-circle');
  await expect(page.getByText('No upcoming events listed right now')).toBeVisible();
  const suggested = page.getByRole('region', { name: 'Similar groups around Asheville' });
  await expect(suggested.getByRole('listitem').first()).toContainText('Sample Bluegrass Pickers');
  await expect(suggested.getByRole('link', { name: 'Browse all 3 groups' })).toBeVisible();
});

test('a group page tells search engines what it is', async ({ page }) => {
  await page.goto('/groups/sample-fiddle-circle');
  await expect(page).toHaveTitle('Sample Fiddle Circle in Black Mountain, NC | AVL GO');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    /\/groups\/sample-fiddle-circle$/
  );
  const nodes = await graph(page);
  expect(nodes).toContainEqual(
    expect.objectContaining({ '@type': 'Organization', name: 'Sample Fiddle Circle' })
  );
  expect(nodes).toContainEqual(
    expect.objectContaining({
      '@type': 'WebPage',
      breadcrumb: expect.objectContaining({ '@type': 'BreadcrumbList' }) as object,
    })
  );
});
