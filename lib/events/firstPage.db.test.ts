import { beforeEach, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { events } from '@/lib/db/schema';
import { DEFAULT_BLOCKED_KEYWORDS } from '@/lib/config/defaultFilters';
import { addDaysToDateString } from '@/lib/utils/dateFilters';
import { getTodayStringEastern, parseAsEastern } from '@/lib/utils/timezone';

// Next's cache works only inside Next
vi.mock('next/cache', () => ({ unstable_cache: (load: unknown) => load }));

const { getFirstPage } = await import('./firstPage');
const { queryFilteredEvents } = await import('@/lib/db/queries/events');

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
const titles = async () => (await getFirstPage()).firstDays.map(({ title }) => title).sort();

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
  expect(await titles()).toHaveLength(30);
});

it('sends the feed every event of the plain list, and the others on its next page', async () => {
  const early = parseAsEastern(getTodayStringEastern(), '09:00:00');
  await add(names('ordinary', 260), 0, { score: 5, startDate: early });
  await add(['third day'], 2);
  await add(['third day, ordinary'], 2, { score: 5 });
  const { events, nextCursor, firstDays } = await getFirstPage();
  expect(firstDays.map(({ title }) => title)).toEqual(['third day']);
  expect(events).toHaveLength(251);
  expect(events.at(-1)?.title).toBe('third day');

  const next = await queryFilteredEvents({ cursor: nextCursor!, limit: 100 });
  expect(next.events).toHaveLength(12);
  expect(new Set([...events, ...next.events].map(({ id }) => id)).size).toBe(262);
});

it('has no next page when the first one holds everything', async () => {
  await add(names('today', 4), 0);
  expect((await getFirstPage()).nextCursor).toBeNull();
});
