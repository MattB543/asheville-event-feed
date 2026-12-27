import { beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from './index';
import { events } from './schema';
import { restoreCalendarUrls } from './calendarUrls';
import { upsertScrapedEvent } from './upsertScrapedEvent';
import type { ScrapedEvent } from '@/lib/scrapers/types';

const URL = 'https://example.com/events/bluegrass-jam';
const scraped = (over: Partial<ScrapedEvent> = {}): ScrapedEvent => ({
  sourceId: 'bluegrass-jam',
  source: 'AVL_TODAY',
  title: 'Bluegrass Jam',
  description: 'Bring an instrument.',
  startDate: new Date('2026-11-07T00:00:00Z'),
  location: 'Jack of the Wood, Asheville, NC',
  price: '$10',
  url: URL,
  imageUrl: 'https://example.com/poster.jpg',
  ...over,
});
const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);
const stored = async () => (await db.select().from(events).where(eq(events.url, URL)))[0];

describe('saving a scraped event', () => {
  beforeEach(async () => {
    await db.execute(sql`TRUNCATE events CASCADE`);
  });

  it('reuses a previous calendar URL only for the session that owned it', async () => {
    const startDate = new Date('2027-01-03T00:00Z');
    const url = URL + '#2027-01-03-' + startDate.getTime();
    await upsertScrapedEvent(
      scraped({
        source: 'UDHARMA',
        sourceId: 'udharma-gc-series@google.com-' + startDate.getTime(),
        url,
        startDate,
      })
    );
    const session = (name: string) =>
      scraped({
        source: 'UDHARMA',
        sourceId: 'udharma-gc-' + name + '-2027-01-02',
        url: URL + '#' + name,
        startDate,
      });
    const rows = [session('other'), session('series')];
    await restoreCalendarUrls(rows);
    expect(rows.map((row) => row.url)).toEqual([URL + '#other', url]);
    for (const row of rows) await upsertScrapedEvent(row);
    expect(await db.select({ id: events.id }).from(events)).toHaveLength(2);
  });

  it.each([
    ['UDHARMA', 'udharma-gc-demo', 'udharma-gc-demo-2027-01-02', '2027-01-02T00:00Z'],
    ['ASHEVILLE_ON_BIKES', 'aob-demo@google.com', 'aob-ical-demo', '2027-01-02T00:00Z'],
    ['ASHEVILLE_ON_BIKES', 'aob-demo@google.com', 'aob-ical-demo-2027-01-02', '2027-01-01T05:00Z'],
  ] as const)(
    'updates the legacy all-day calendar row for %s (%s) instead of duplicating it',
    async (source, oldId, sourceId, oldDate) => {
      const startDate = new Date(oldDate);
      const url = URL + '#2027-01-02-' + startDate.getTime();
      await upsertScrapedEvent(
        scraped({ source, sourceId: oldId + '-' + startDate.getTime(), url, startDate })
      );
      const current = scraped({
        source,
        sourceId,
        url: URL + '#new',
        timeUnknown: true,
        startDate: new Date('2027-01-02T05:00Z'),
      });
      await restoreCalendarUrls([current]);
      expect(current.url).toBe(url);
      expect(await upsertScrapedEvent(current)).toEqual({ inserted: false });
      expect((await db.select().from(events)).map((e) => e.startDate)).toEqual([current.startDate]);
      const timed = { ...current, url: URL + '#changed', timeUnknown: false };
      await restoreCalendarUrls([timed]);
      expect(timed.url).toBe(url);
    }
  );

  it('clears only derived scores when a listing changes its daily cadence', async () => {
    await upsertScrapedEvent(scraped());
    const override = { score: 20 };
    for (const type of ['daily', undefined] as const) {
      await db
        .update(events)
        .set({ score: 5, scoreReason: 'old', scoreSocial: 3, scoreOverride: override });
      await upsertScrapedEvent(scraped({ recurringType: type }));
      expect(await stored()).toMatchObject({
        score: null,
        scoreReason: null,
        scoreSocial: null,
        scoreOverride: override,
      });
    }
  });
  it('saves daily recurrence, refreshes the end date and clears it on a one-off', async () => {
    const first = inDays(20),
      last = inDays(30);
    for (const recurringEndDate of [first, last]) {
      await upsertScrapedEvent(scraped({ recurringType: 'daily', recurringEndDate }));
      expect(await stored()).toMatchObject({ recurringType: 'daily', recurringEndDate });
    }
    await upsertScrapedEvent(scraped());
    expect(await stored()).toMatchObject({ recurringType: null, recurringEndDate: null });
  });

  it('inserts a new URL, then updates it on the next scrape', async () => {
    expect(await upsertScrapedEvent(scraped())).toEqual({ inserted: true });
    expect(await upsertScrapedEvent(scraped({ location: 'New Venue' }))).toEqual({
      inserted: false,
    });
    expect((await stored()).location).toBe('New Venue');
  });

  it('keeps a known price when the source drops to Unknown, and the longer description', async () => {
    await upsertScrapedEvent(scraped({ description: 'A long, full description of the jam.' }));
    await upsertScrapedEvent(scraped({ price: 'Unknown', description: 'Short.' }));
    const row = await stored();
    expect(row.price).toBe('$10');
    expect(row.description).toBe('A long, full description of the jam.');
  });

  it('keeps what an admin edited through later scrapes', async () => {
    await upsertScrapedEvent(scraped());
    await db
      .update(events)
      .set({
        title: 'Bluegrass Jam (Upstairs)',
        price: 'Free',
        editedFields: { title: 'Bluegrass Jam', price: '$10' },
      })
      .where(eq(events.url, URL));

    await upsertScrapedEvent(scraped({ price: '$12', location: 'Moved Venue' }));
    const row = await stored();
    expect(row.title).toBe('Bluegrass Jam (Upstairs)');
    expect(row.price).toBe('Free');
    expect(row.location).toBe('Moved Venue');
    expect(row.editedFields).toEqual({ title: 'Bluegrass Jam', price: '$10' });
  });

  it('treats a new title on the URL as a new event: edits and AI work are dropped', async () => {
    await upsertScrapedEvent(scraped());
    await db
      .update(events)
      .set({
        title: 'Edited',
        editedFields: { title: 'Bluegrass Jam' },
        tags: ['Live Music'],
        score: 20,
      })
      .where(eq(events.url, URL));

    await upsertScrapedEvent(scraped({ title: 'Open Mic Night', price: '$5' }));
    const row = await stored();
    expect(row.title).toBe('Open Mic Night');
    expect(row.price).toBe('$5');
    expect(row.editedFields).toEqual({});
    expect(row.tags).toEqual([]);
    expect(row.score).toBeNull();
  });

  it('never replaces a real description with a blank one', async () => {
    await upsertScrapedEvent(scraped({ description: 'Jazz' }));
    await upsertScrapedEvent(scraped({ description: ' \n            \n ' }));
    expect((await stored()).description).toBe('Jazz');
  });

  it('has the summary written again when the first description arrives, and only then', async () => {
    const startDate = inDays(7);
    await upsertScrapedEvent(scraped({ startDate }));
    // As older scrapes stored it
    await db.update(events).set({ description: ' \n      ' }).where(eq(events.url, URL));
    const withSummary = () =>
      db
        .update(events)
        .set({
          aiSummary: 'Live music.',
          tags: ['Live Music'],
          aiAttempts: 3,
          aiNextAttemptAt: new Date('2030-01-01'),
        })
        .where(eq(events.url, URL));
    await withSummary();

    await upsertScrapedEvent(scraped({ startDate, description: undefined }));
    expect((await stored()).aiSummary).toBe('Live music.');

    await upsertScrapedEvent(scraped({ startDate, description: 'Jazz' }));
    expect(await stored()).toMatchObject({
      description: 'Jazz',
      aiSummary: null,
      tags: ['Live Music'],
      aiAttempts: 0,
      aiNextAttemptAt: null,
    });

    await withSummary();
    await upsertScrapedEvent(
      scraped({ startDate, description: 'Pickers trade tunes by the fire until ten.' })
    );
    expect((await stored()).aiSummary).toBe('Live music.');
  });

  it('keeps the old summary when the event starts before the AI would write it again', async () => {
    const startDate = inDays(0.1);
    await upsertScrapedEvent(scraped({ startDate, description: undefined }));
    await db.update(events).set({ aiSummary: 'Live music.' }).where(eq(events.url, URL));

    await upsertScrapedEvent(scraped({ startDate, description: 'Jazz' }));
    expect(await stored()).toMatchObject({ description: 'Jazz', aiSummary: 'Live music.' });
  });

  it('keeps our copy of a Facebook image over the fresh Facebook link', async () => {
    const fb = 'https://scontent-atl3-2.xx.fbcdn.net/v/poster.jpg?oe=6A000000';
    const copy = 'https://x.supabase.co/storage/v1/object/public/event-images/facebook/1.jpg?v=1';
    await upsertScrapedEvent(scraped({ imageUrl: fb }));
    await db.update(events).set({ imageUrl: copy }).where(eq(events.url, URL));

    await upsertScrapedEvent(scraped({ imageUrl: fb.replace('poster', 'fresh') }));
    expect((await stored()).imageUrl).toBe(copy);
    // A new event on the URL brings its own image
    await upsertScrapedEvent(scraped({ title: 'Open Mic Night', imageUrl: fb }));
    expect((await stored()).imageUrl).toBe(fb);
  });

  it('gives a page to the venue whose own calendar lists it, for good', async () => {
    await upsertScrapedEvent(scraped());
    const own = {
      source: 'VENUE_CALENDAR',
      sourceId: 'jack-1',
      title: 'Bluegrass Jam | Early Set',
    };
    expect(await upsertScrapedEvent(scraped(own as Partial<ScrapedEvent>))).toEqual({
      inserted: false,
    });
    expect(await stored()).toMatchObject(own);

    await db.update(events).set({ aiSummary: 'A jam.' }).where(eq(events.url, URL));
    expect(await upsertScrapedEvent(scraped())).toEqual({ inserted: false });
    expect(await stored()).toMatchObject({ ...own, aiSummary: 'A jam.' });
  });

  it('lets a rescheduled duplicate be judged again', async () => {
    await upsertScrapedEvent(scraped());
    await db.update(events).set({ dedupedAt: new Date() }).where(eq(events.url, URL));

    await upsertScrapedEvent(scraped());
    expect((await stored()).dedupedAt).not.toBeNull();

    await upsertScrapedEvent(scraped({ startDate: new Date('2026-11-14T00:00:00Z') }));
    expect((await stored()).dedupedAt).toBeNull();
  });
});
