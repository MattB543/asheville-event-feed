import { beforeEach, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { events } from '@/lib/db/schema';
import { DEFAULT_BLOCKED_KEYWORDS } from '@/lib/config/defaultFilters';
import { addDaysToDateString, getWeekendDays } from '@/lib/utils/dateFilters';
import { parseAsEastern } from '@/lib/utils/timezone';

// Next's cache works only inside Next
vi.mock('next/cache', () => ({ unstable_cache: (load: unknown) => load }));

const { GET } = await import('@/app/api/events/route');
const { getWeekendRows } = await import('./weekend');

// Sunday is part of the weekend whatever day the tests run
const [, , SUNDAY] = getWeekendDays();
const at = (date: string, time = '19:00:00') => parseAsEastern(date, time);

const add = (title: string, more: Partial<typeof events.$inferInsert> = {}) =>
  db.insert(events).values({
    sourceId: title,
    source: 'AVL_TODAY',
    url: `https://example.com/${encodeURIComponent(title)}`,
    title,
    location: 'Eulogy, 10 Buxton Ave, Asheville, NC',
    startDate: at(SUNDAY),
    ...more,
  });

beforeEach(async () => {
  await db.execute(sql`TRUNCATE events CASCADE`);
});

it("lists what the feed's weekend filter shows a first-time visitor", async () => {
  const ends = at(addDaysToDateString(SUNDAY, 14));
  await add('Concert');
  await add('Unscored talk', { score: null });
  await add('Monday', { startDate: at(addDaysToDateString(SUNDAY, 1)) });
  await add('Spam', { description: `Join us: ${DEFAULT_BLOCKED_KEYWORDS[0]}` });
  await add('Online', { location: 'Online' });
  await add('Camp', { source: 'CAMPS' });
  await add('Hidden', { hidden: true });
  await add('Exhibition from Sunday', { recurringType: 'daily', recurringEndDate: ends });
  await add('Exhibition from last week', {
    recurringType: 'daily',
    recurringEndDate: ends,
    startDate: at(addDaysToDateString(SUNDAY, -7)),
  });

  const response = await GET(
    new NextRequest('http://localhost/api/events?dateFilter=weekend&includeMetadata=false')
  );
  const feed = ((await response.json()) as { events: { title: string }[] }).events;
  const titles = (rows: { title: string }[]) => rows.map(({ title }) => title).sort();
  expect(titles(feed)).toEqual(['Concert', 'Unscored talk']);
  expect(titles(await getWeekendRows())).toEqual(titles(feed));
});

it('keeps pictures stored in the row itself out of the cache', async () => {
  await add('Old picture', { imageUrl: `data:image/png;base64,${'A'.repeat(1000)}` });
  await add('Library', { imageUrl: '//example.com/a.jpg' });
  const images = (await getWeekendRows()).map(({ title, imageUrl }) => [title, imageUrl]);
  expect(Object.fromEntries(images)).toEqual({
    'Old picture': null,
    Library: 'https://example.com/a.jpg',
  });
});
