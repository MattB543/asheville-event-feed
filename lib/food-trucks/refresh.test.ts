import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { refreshFoodTrucks, type StopRow, type StopStore } from './refresh';
import type { FoodTruck, Place, RawStop, StopSource } from './types';

const NOW = new Date('2026-12-20T15:00:00Z');
const HOUR = 60 * 60 * 1000;
const TRUCKS = [{ key: 'taco-bus', name: 'Taco Bus', aliases: ['TB'] }] as unknown as FoodTruck[];
const PLACES = [
  { key: 'pub', name: 'The Pub', aliases: [], address: '1 Main St', town: 'Asheville' },
] as unknown as Place[];

/** Keeps rows the way the table does */
function memoryStore(rows: StopRow[] = []) {
  const store: StopStore & { rows: StopRow[] } = {
    rows,
    upcoming(source, today) {
      const own = store.rows.filter((row) => row.source === source && row.stopDate >= today);
      const newest = Math.max(...own.map((row) => row.checkedAt!.getTime()));
      return Promise.resolve({
        stops: own.length,
        checkedAt: own.length ? new Date(newest) : null,
      });
    },
    replace(source, today, next) {
      store.rows = store.rows.filter((row) => row.source !== source || row.stopDate < today);
      store.rows.push(...next);
      return Promise.resolve();
    },
  };
  return store;
}

const raw = (stop: Partial<RawStop> = {}): RawStop => ({
  truckName: 'Taco Bus',
  date: '2026-12-21',
  start: '17:00',
  end: '20:00',
  ...stop,
});

function source(key: string, read: StopSource['read'] | RawStop[], extra = {}): StopSource {
  return {
    key,
    name: key,
    pageUrl: `https://${key}.example`,
    placeKey: 'pub',
    trusted: false,
    read: Array.isArray(read) ? () => Promise.resolve(read) : read,
    ...extra,
  };
}

const run = (sources: StopSource[], store: StopStore, now = NOW, timeoutMs = 1000) =>
  refreshFoodTrucks({ sources, trucks: TRUCKS, places: PLACES, store, now, timeoutMs });

const stored = (key: string, date: string, checkedAt = NOW): StopRow => ({
  source: key,
  truckKey: 'taco-bus',
  truckName: 'Taco Bus',
  stopDate: date,
  startTime: null,
  endTime: null,
  placeKey: 'pub',
  placeName: 'The Pub',
  checkedAt,
});

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('refreshFoodTrucks', () => {
  it('asks for today through 60 days out, in Eastern time', async () => {
    const read = vi.fn(() => Promise.resolve([]));
    await run([source('a', read)], memoryStore(), new Date('2026-12-21T03:00:00Z'));
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({ today: '2026-12-20', until: '2027-02-18' })
    );
  });

  it('replaces a source from today on and keeps the past', async () => {
    const old = new Date(NOW.getTime() - 6 * HOUR);
    const store = memoryStore([
      stored('a', '2026-12-19', old),
      stored('a', '2026-12-20', old),
      stored('a', '2026-12-25', old),
      stored('b', '2026-12-25', old),
    ]);
    const result = await run([source('a', [raw()])], store);
    expect(result.sources).toEqual([
      { key: 'a', ok: true, stops: 1, ms: expect.any(Number) as number },
    ]);
    expect(store.rows.map((row) => [row.source, row.stopDate, row.checkedAt])).toEqual([
      ['a', '2026-12-19', old],
      ['b', '2026-12-25', old],
      ['a', '2026-12-21', NOW],
    ]);
  });

  it('keeps the stops of a source that fails, and reads the others', async () => {
    const store = memoryStore([stored('a', '2026-12-25')]);
    const broken = () => Promise.reject(new Error('page changed'));
    const result = await run([source('a', broken), source('b', [raw()])], store);
    expect(result.sources).toMatchObject([
      { key: 'a', ok: false, stops: 0, error: 'page changed' },
      { key: 'b', ok: true, stops: 1 },
    ]);
    expect(store.rows.map((row) => row.source)).toEqual(['a', 'b']);
  });

  it('gives up on a source that never answers, and tells it to stop', async () => {
    let signal: AbortSignal | undefined;
    const hangs: StopSource['read'] = (range) => {
      signal = range.signal;
      return new Promise(() => {});
    };
    const result = await run([source('a', hangs), source('b', [raw()])], memoryStore(), NOW, 20);
    expect(result.sources).toMatchObject([
      { ok: false, error: 'timed out after 0.02s' },
      { ok: true },
    ]);
    expect(signal?.aborted).toBe(true);
  });

  it('takes a schedule of 3+ stops going empty as a failure for 3 days', async () => {
    const dates = ['2026-12-25', '2026-12-26', '2026-12-27'];
    const seen = (hoursAgo: number, days = dates) =>
      memoryStore(days.map((date) => stored('a', date, new Date(NOW.getTime() - hoursAgo * HOUR))));

    const recent = seen(71);
    const failed = await run([source('a', [])], recent);
    expect(failed.sources[0]).toMatchObject({ ok: false });
    expect(failed.sources[0].error).toMatch(/^went empty: 3 upcoming/);
    expect(recent.rows).toHaveLength(3);

    const longGone = seen(72);
    expect((await run([source('a', [])], longGone)).sources[0].ok).toBe(true);
    expect(longGone.rows).toEqual([]);

    const few = seen(1, dates.slice(1));
    expect((await run([source('a', [])], few)).sources[0].ok).toBe(true);
    expect(few.rows).toEqual([]);
  });

  it('matches trucks and places, and reports the names it does not know', async () => {
    const store = memoryStore();
    const aggregator = source(
      'list',
      [
        raw({ truckName: 'TB', placeName: 'Pub' }),
        raw({ truckName: 'Mystery Wagon', placeName: 'Field Day', address: '9 Far Rd' }),
        raw({ truckName: 'TB', date: '2026-12-22', address: '1 Main Street, Asheville' }),
      ],
      { placeKey: undefined }
    );
    const result = await run([aggregator], store);
    expect(store.rows.map((row) => [row.truckKey, row.placeKey, row.placeName])).toEqual([
      ['taco-bus', 'pub', 'Pub'],
      [null, null, 'Field Day'],
      ['taco-bus', 'pub', '1 Main Street, Asheville'],
    ]);
    expect(result.unmatchedTrucks).toEqual(['Mystery Wagon (list)']);
    expect(result.unmatchedPlaces).toEqual(['Field Day (list)']);
  });

  it("uses the truck of a truck's own schedule, and fails a source with an unknown key", async () => {
    const store = memoryStore();
    const own = { placeKey: undefined, truckKey: 'taco-bus' };
    const result = await run(
      [
        source('own', [raw({ truckName: 'Bus!', placeName: 'The Pub' })], own),
        source('typo', [raw()], { placeKey: 'pubb' }),
      ],
      store
    );
    expect(store.rows).toMatchObject([{ truckKey: 'taco-bus', truckName: 'Bus!' }]);
    expect(result.sources[1].error).toBe('placeKey "pubb" is not in places.json');
  });

  it('drops duplicates, impossible dates and times, and stops outside the range', async () => {
    const store = memoryStore();
    await run(
      [
        source('a', [
          raw({ start: null, end: null }),
          raw(),
          raw({ truckName: 'The Taco Bus', end: null }),
          raw({ start: '11:00', end: '14:00' }), // A second shift
          raw({ date: '2027-02-29' }),
          raw({ date: '2026-12-19' }),
          raw({ date: '2027-02-19' }),
          raw({ date: '2026-12-23', start: '5pm', end: '25:00' }),
          raw({ truckName: ' ' }),
          raw({ date: '2026-12-24', start: '16:00', end: '16:00' }), // An end nobody set
        ]),
      ],
      store
    );
    expect(store.rows.map((row) => [row.stopDate, row.startTime, row.endTime]).sort()).toEqual([
      ['2026-12-21', '11:00', '14:00'],
      ['2026-12-21', '17:00', '20:00'],
      ['2026-12-23', null, null],
      ['2026-12-24', '16:00', null],
    ]);
  });
});
