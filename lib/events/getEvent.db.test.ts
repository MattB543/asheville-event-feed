import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { events } from '@/lib/db/schema';

// Next's cache works only inside Next
vi.mock('next/cache', () => ({ unstable_cache: (load: unknown) => load }));

const { getNextDate } = await import('./getEvent');

const NOW = new Date('2026-12-24T17:00:00Z');
const EULOGY = 'Eulogy, 10 Buxton Ave, Asheville, NC';
const viewed = {
  title: 'Open Mic',
  location: EULOGY as string | null,
  organizer: 'City Arts' as string | null,
  startDate: new Date('2026-12-26T00:00:00Z'),
};

let nextId = 0;
const add = (startDate: string, more: Partial<typeof events.$inferInsert> = {}) => {
  const url = `https://example.com/${++nextId}`;
  return db.insert(events).values({
    sourceId: url,
    source: 'AVL_TODAY',
    url,
    title: viewed.title,
    location: EULOGY,
    organizer: viewed.organizer,
    startDate: new Date(startDate),
    ...more,
  });
};
const next = async (event = viewed) =>
  (await getNextDate(event, NOW))?.startDate.toISOString().slice(0, 10) ?? null;

describe('getNextDate', () => {
  beforeEach(async () => {
    await db.execute(sql`TRUNCATE events CASCADE`);
  });

  it('finds the soonest date after the viewed one, with or without an embedding', async () => {
    await add('2027-01-08T00:00:00Z', { embedding: Array<number>(1536).fill(0.1) });
    await add('2027-01-02T00:00:00Z', { title: 'OPEN \u00a0mic ' });
    // Still ahead of today, but before the date the visitor came for
    await add('2026-12-25T00:00:00Z');
    await add('2026-12-26T00:00:00Z');
    expect(await next()).toBe('2027-01-02');
  });

  it('starts from today for an event long over', async () => {
    const old = { ...viewed, startDate: new Date('2026-12-01T00:00:00Z') };
    await add('2026-12-08T00:00:00Z');
    await add('2026-12-24T15:00:00Z');
    await add('2027-01-02T00:00:00Z');
    expect(await next(old)).toBe('2027-01-02');
    // This morning's may be later today when its listing has no time
    await add('2026-12-24T05:00:00Z', { timeUnknown: true });
    expect(await next(old)).toBe('2026-12-24');
  });

  it('leaves out other places, other titles and what the site does not list', async () => {
    await add('2026-12-27T00:00:00Z', { title: 'Open Mic Comedy' });
    await add('2026-12-27T00:00:00Z', { location: 'The Odd, 1045 Haywood Rd, Asheville, NC' });
    await add('2026-12-27T00:00:00Z', { hidden: true });
    await add('2026-12-27T00:00:00Z', { deadAt: NOW });
    await add('2026-12-27T00:00:00Z', { dedupedAt: NOW });
    expect(await next()).toBeNull();

    // One organizer at two addresses, where the location names no venue
    await add('2026-12-27T00:00:00Z', { location: '202 Patton Ave, Asheville, NC' });
    await add('2026-12-28T00:00:00Z', { location: '101 Main St, Asheville, NC' });
    expect(await next({ ...viewed, location: '101 Main Street, Asheville' })).toBe('2026-12-28');

    await add('2026-12-27T00:00:00Z', { location: 'Online' });
    expect(await next({ ...viewed, location: 'Online' })).toBeNull();
  });

  it("offers no one else's event where the listings name only the town", async () => {
    const inTown = { ...viewed, location: 'Asheville, NC' };
    await add('2026-12-27T00:00:00Z', { location: inTown.location, organizer: 'Someone Else' });
    await add('2026-12-28T00:00:00Z', { location: inTown.location, organizer: null });
    expect(await next(inTown)).toBeNull();
    expect(await next({ ...inTown, organizer: null })).toBeNull();
    await add('2026-12-29T00:00:00Z', { location: inTown.location });
    expect(await next(inTown)).toBe('2026-12-29');
  });
});
