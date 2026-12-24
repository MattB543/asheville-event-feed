import { beforeEach, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { events } from '@/lib/db/schema';
import { DEFAULT_BLOCKED_KEYWORDS } from '@/lib/config/defaultFilters';
import { addDaysToDateString } from '@/lib/utils/dateFilters';
import { getTodayStringEastern, parseAsEastern } from '@/lib/utils/timezone';

// Next's cache works only inside Next
vi.mock('next/cache', () => ({ unstable_cache: (load: unknown) => load }));

const { getFirstDays } = await import('./firstDays');

const add = (titles: string[], day: number, more: Partial<typeof events.$inferInsert> = {}) =>
  db.insert(events).values(
    titles.map((title) => ({
      sourceId: title,
      source: 'AVL_TODAY',
      url: `https://example.com/${encodeURIComponent(title)}`,
      title,
      location: 'Eulogy, 10 Buxton Ave, Asheville, NC',
      startDate: parseAsEastern(addDaysToDateString(getTodayStringEastern(), day), '23:00:00'),
      score: 15,
      ...more,
    }))
  );
const names = (label: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${label} ${String(i).padStart(2, '0')}`);
const titles = async () => (await getFirstDays()).map(({ title }) => title).sort();

beforeEach(async () => {
  await db.execute(sql`truncate events cascade`);
});

it('lists every top event of three days, however many, and nothing the feed leaves out', async () => {
  await add(names('today', 20), 0);
  await add(names('tomorrow', 20), 1);
  await add(names('third day', 5), 2);
  await add(['fourth day'], 3);
  await add(['ordinary'], 0, { score: 14 });
  await add(['not scored yet'], 0, { score: null });
  await add(['hidden'], 0, { hidden: true });
  await add(['spam'], 0, { description: DEFAULT_BLOCKED_KEYWORDS[0] });
  expect(await titles()).toEqual([
    ...names('third day', 5),
    ...names('today', 20),
    ...names('tomorrow', 20),
  ]);
});

it('goes on to 30 events in a quiet week', async () => {
  await add(names('today', 4), 0);
  await add(names('next week', 40), 7);
  expect(await getFirstDays()).toHaveLength(30);
});
