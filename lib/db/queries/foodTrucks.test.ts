import { describe, expect, it } from 'vitest';
import type { FoodTruck, Place, StopSource } from '@/lib/food-trucks/types';
import { mergeStops, type StoredStop } from './foodTrucks';

const NOW = new Date('2026-12-20T15:00:00Z');
const trucks = [{ key: 'taco-bus', name: 'Taco Bus' }] as unknown as FoodTruck[];
const places = [
  {
    key: 'pub',
    name: 'The Pub',
    address: '1 Main St',
    town: 'Asheville',
    lat: 35.5,
    lng: -82.5,
    url: 'https://pub.example',
  },
] as unknown as Place[];

const source = (key: string, extra: Partial<StopSource> = {}): StopSource => ({
  key,
  name: key.toUpperCase(),
  pageUrl: `https://${key}.example`,
  trusted: false,
  read: () => Promise.resolve([]),
  ...extra,
});
const sources = [
  source('truck', { truckKey: 'taco-bus' }),
  source('venue', { placeKey: 'pub' }),
  source('list', { trusted: true }),
];

let nextId = 0;
const row = (extra: Partial<StoredStop> = {}): StoredStop => ({
  id: String(++nextId),
  source: 'venue',
  truckKey: 'taco-bus',
  truckName: 'TB',
  stopDate: '2026-12-21',
  startTime: '17:00',
  endTime: '20:00',
  placeKey: 'pub',
  placeName: 'Pub',
  address: null,
  lat: null,
  lng: null,
  url: null,
  checkedAt: '2026-12-20T09:10:00.000Z',
  ...extra,
});
const merge = (rows: StoredStop[]) => mergeStops(rows, { sources, trucks, places, now: NOW });

describe('mergeStops', () => {
  it("shows the directory's truck and place", () => {
    expect(merge([row()])).toEqual([
      {
        truckKey: 'taco-bus',
        truckName: 'Taco Bus',
        date: '2026-12-21',
        start: '17:00',
        end: '20:00',
        // Only what the page uses: no url
        place: {
          key: 'pub',
          name: 'The Pub',
          address: '1 Main St',
          town: 'Asheville',
          lat: 35.5,
          lng: -82.5,
        },
        sources: [{ name: 'VENUE', url: 'https://venue.example' }],
      },
    ]);
  });

  it('gives stops at one place the same object, so the page holds it once', () => {
    const [first, second] = merge([row(), row({ stopDate: '2026-12-22' })]);
    expect(second.place).toBe(first.place);
  });

  it("prefers the venue's times when both have them", () => {
    const [stop, ...rest] = merge([
      row({ source: 'truck', startTime: '16:00', url: 'https://truck.example/stop' }),
      row(),
    ]);
    expect(rest).toEqual([]);
    expect(stop.start).toBe('17:00');
    expect(stop.sources).toEqual([
      { name: 'VENUE', url: 'https://venue.example' },
      { name: 'TRUCK', url: 'https://truck.example/stop' },
    ]);
  });

  it('prefers a source with times over a venue without', () => {
    const [stop, ...rest] = merge([
      row({ startTime: null, endTime: null }),
      row({ source: 'truck', startTime: '16:00' }),
    ]);
    expect(rest).toEqual([]);
    expect(stop.start).toBe('16:00');
    expect(stop.sources.map((link) => link.name)).toEqual(['TRUCK', 'VENUE']);
  });

  it('keeps two shifts from one source', () => {
    const stops = merge([row(), row({ startTime: '11:00' }), row({ source: 'truck' })]);
    expect(stops.map((stop) => stop.start)).toEqual(['11:00', '17:00']);
  });

  it('keeps a shift only one source lists, and links each shift to its own listing', () => {
    const stops = merge([
      row({
        source: 'truck',
        startTime: '11:00',
        endTime: '14:00',
        url: 'https://t.example/lunch',
      }),
      row({ source: 'truck', startTime: '17:30', endTime: null, url: 'https://t.example/dinner' }),
      row({ url: 'https://venue.example/dinner' }),
    ]);
    expect(stops.map((stop) => [stop.start, stop.sources.map((link) => link.url)])).toEqual([
      ['11:00', ['https://t.example/lunch']],
      ['17:00', ['https://venue.example/dinner', 'https://t.example/dinner']],
    ]);
  });

  it('shows a name we do not know only from a trusted source', () => {
    const unknown = { truckKey: null, truckName: 'Babysitting' };
    expect(merge([row(unknown)])).toEqual([]);
    expect(merge([row({ truckKey: 'gone' })])).toEqual([]);
    const [stop] = merge([
      row({ ...unknown, source: 'list', placeKey: null, placeName: 'Field', address: '9 Far Rd' }),
    ]);
    expect(stop).toMatchObject({
      truckKey: null,
      truckName: 'Babysitting',
      place: { key: null, name: 'Field', address: '9 Far Rd', town: null },
    });
  });

  it('hides stops not confirmed for 7 days and those of a removed source', () => {
    expect(merge([row({ checkedAt: '2026-12-13T14:59:00.000Z' })])).toEqual([]);
    expect(merge([row({ checkedAt: '2026-12-13T15:01:00.000Z' })])).toHaveLength(1);
    expect(merge([row({ source: 'removed' })])).toEqual([]);
  });

  it('sorts by date, then time with unknown last, then place and truck', () => {
    const at = (stopDate: string, startTime: string | null, placeName: string) =>
      row({ source: 'list', stopDate, startTime, placeKey: null, placeName });
    const stops = merge([
      at('2026-12-22', '11:00', 'A'),
      at('2026-12-21', null, 'B'),
      at('2026-12-21', '17:00', 'D'),
      at('2026-12-21', '17:00', 'C'),
    ]);
    expect(stops.map((stop) => stop.place.name)).toEqual(['C', 'D', 'B', 'A']);
  });
});
