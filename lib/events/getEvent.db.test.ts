import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { events } from '@/lib/db/schema';

// Next's cache works only inside Next
vi.mock('next/cache', () => ({ unstable_cache: (load: unknown) => load }));

const { getEventBySlug, getNextDate, getSimilarEvents } = await import('./getEvent');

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

/** An embedding this similar to VIEWED's */
const like = (similarity: number) => [
  similarity,
  Math.sqrt(1 - similarity ** 2),
  ...Array<number>(1534).fill(0),
];
const VIEWED = 'aaaaaa00-0000-4000-8000-000000000001';
/** At noon in Asheville, this many days from now */
const inDays = (days: number) => {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return `${date.toISOString().slice(0, 10)}T17:00:00.000Z`;
};

describe('getSimilarEvents', () => {
  beforeEach(async () => {
    await db.execute(sql`TRUNCATE events CASCADE`);
    await add(inDays(-3), { id: VIEWED, title: 'Viewed', embedding: like(1) });
  });

  it('lists each event once, on its soonest date, most similar first', async () => {
    await add(inDays(9), { title: 'Trivia', description: 'Weekly', embedding: like(0.9) });
    await add(inDays(2), { title: 'Trivia', description: 'Weekly', embedding: like(0.7) });
    await add(inDays(1), { title: 'Trivia', description: 'One night', embedding: like(0.6) });
    await add(inDays(5), { title: 'Bingo', aiSummary: 'Numbers', embedding: like(0.8) });
    await add(inDays(6), { title: 'Bingo', description: '', embedding: like(0.75) });
    // Neither similar enough, over, nor shown on the site
    await add(inDays(1), { title: 'Ballet', embedding: like(0.4) });
    await add(inDays(-1), { title: 'Over', embedding: like(0.9) });
    await add(inDays(1), { title: 'No embedding' });
    await add(inDays(1), { title: 'Hidden', hidden: true, embedding: like(0.9) });
    await add(inDays(1), { title: 'Copy', dedupedAt: NOW, embedding: like(0.9) });

    const { cards, suggestions } = await getSimilarEvents(VIEWED);
    expect(
      cards.map((card) => [card.title, card.description, card.startDate, card.isRecurring])
    ).toEqual([
      ['Bingo', null, inDays(5), true],
      ['Trivia', 'Weekly', inDays(2), true],
      ['Trivia', 'One night', inDays(1), false],
    ]);
    expect(cards[0].aiSummary).toBe('Numbers');
    expect(suggestions).toEqual([]);
  });

  it('lists 20 cards, from the 50 closest events', async () => {
    // The closest 30 are one event's dates, so 20 others make up the 50
    for (let i = 0; i < 30; i++) {
      await add(inDays(i + 1), { title: 'Daily', embedding: like(0.95) });
    }
    for (let i = 0; i < 25; i++) {
      await add(inDays(1), { title: `Other ${i}`, embedding: like(0.9 - i / 100) });
    }
    const { cards } = await getSimilarEvents(VIEWED);
    expect(cards.map(({ title }) => title)).toEqual([
      'Daily',
      ...Array.from({ length: 19 }, (_, i) => `Other ${i}`),
    ]);
  });

  it('looks past the 50 closest events for suggestions, not for cards', async () => {
    // The soonest is the last one added, and none of its dates is closer than another
    for (let i = 55; i > 0; i--) {
      await add(inDays(i), { title: 'Daily', tags: ['Dance'], embedding: like(0.95) });
    }
    await add(inDays(3), { title: 'Bingo', tags: ['Games'], embedding: like(0.9) });
    const { cards, suggestions } = await getSimilarEvents(VIEWED, { withSuggestions: true });
    expect(cards.map((card) => [card.title, card.startDate, card.tags])).toEqual([
      ['Daily', inDays(1), ['Dance']],
    ]);
    expect(suggestions.map(({ title, startDate }) => [title, startDate])).toEqual([
      ['Daily', inDays(1)],
      ['Bingo', inDays(3)],
    ]);
  });

  it('gives an event that is over candidates for its suggestions, merged by place', async () => {
    const weekly = { title: 'Trivia', location: 'The Odd, 1045 Haywood Rd, Asheville, NC' };
    await add(inDays(9), { ...weekly, description: 'A', score: 9, embedding: like(0.9) });
    await add(inDays(2), { ...weekly, description: 'B', score: 12, embedding: like(0.7) });
    // A summer camp isn't suggested, and doesn't stand in for the event it shares a name with
    await add(inDays(1), { ...weekly, tags: ['Summer Camp'], embedding: like(0.8) });
    // Only a town and no organizer: nothing says these are one event
    const town = { title: 'Open Mic', location: 'Asheville, NC' };
    await add(inDays(3), { ...town, organizer: ' N/A\u00a0', embedding: like(0.65) });
    await add(inDays(4), { ...town, organizer: ' N/A\u00a0', embedding: like(0.6) });

    const { suggestions } = await getSimilarEvents(VIEWED, { withSuggestions: true });
    expect(
      suggestions.map(({ title, startDate, score, similarity }) => [
        title,
        startDate,
        score,
        Number(similarity.toFixed(3)),
      ])
    ).toEqual([
      ['Trivia', inDays(2), 12, 0.9],
      ['Open Mic', inDays(3), null, 0.65],
      ['Open Mic', inDays(4), null, 0.6],
    ]);
  });

  it('finds nothing for an event without an embedding', async () => {
    await add(inDays(1), { embedding: like(0.9) });
    const id = 'aaaaaa00-0000-4000-8000-000000000002';
    await add(inDays(1), { id });
    expect(await getSimilarEvents(id)).toEqual({ cards: [], suggestions: [] });
  });
});

describe('getEventBySlug', () => {
  beforeEach(async () => {
    await db.execute(sql`TRUNCATE events CASCADE`);
  });

  it('shows a hidden event only when asked to, and never sends the embedding', async () => {
    const slug = 'viewed-2027-01-02-aaaaaa';
    await add('2027-01-02T17:00:00Z', {
      id: VIEWED,
      title: 'Viewed',
      hidden: true,
      embedding: like(1),
    });
    expect(await getEventBySlug(slug)).toBeNull();
    const event = await getEventBySlug(slug, { includeHidden: true });
    expect(event?.id).toBe(VIEWED);
    expect(event).not.toHaveProperty('embedding');

    // Another event with the same first six digits doesn't take the hidden one's place for admins
    await add('2027-01-03T17:00:00Z', {
      id: 'aaaaaa00-0000-4000-8000-000000000003',
      title: 'Bike class',
    });
    expect((await getEventBySlug(slug, { includeHidden: true }))?.title).toBe('Viewed');
    expect((await getEventBySlug('bike-class-2027-01-03-aaaaaa'))?.title).toBe('Bike class');
  });
});
