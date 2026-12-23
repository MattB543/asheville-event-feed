import { describe, expect, it } from 'vitest';
import type { FoodTruck, TruckCategory, TruckStop } from '@/lib/food-trucks/types';
import { otherMatches, searchWords } from './search';

const truck = (key: string, extra: Partial<FoodTruck> = {}) =>
  ({
    key,
    name: key,
    aliases: [],
    category: 'Mexican & Latin',
    serves: 'Tacos',
    usualSpot: null,
    ...extra,
  }) as unknown as FoodTruck;

const stop = (truckKey: string, date: string, place: string, town = 'Asheville'): TruckStop => ({
  truckKey,
  truckName: truckKey,
  date,
  start: '16:00',
  end: '20:00',
  place: { key: null, name: place, address: null, town, lat: null, lng: null },
  sources: [],
});

const trucks = [
  truck("José's"),
  truck('Rover', { category: 'BBQ & Southern', serves: 'Brisket' }),
  truck('Quiet'),
];
const stops = [
  stop("José's", '2026-12-22', 'Dry Falls Brewing', 'Hendersonville'),
  stop("José's", '2026-12-23', 'Pub'),
  stop('Rover', '2026-12-24', 'Pub'),
  stop('Rover', '2026-12-30', 'Dry Falls Brewing', 'Hendersonville'),
];
const nextOut = new Map([
  ["José's", { date: '2026-12-23', place: 'Pub' }],
  ['Rover', { date: '2026-12-24', place: 'Pub' }],
]);
const search = (
  query: string,
  { cuisine = null, shown = [] }: { cuisine?: TruckCategory | null; shown?: string[] } = {}
) =>
  otherMatches({
    data: { trucks, stops, updatedAt: null, logos: {} },
    shown: new Set(shown),
    words: searchWords(query),
    cuisine,
    nextOut,
    // The first stop is over
    now: { date: '2026-12-22', time: '21:00' },
  }).map(({ truck: { key }, out }) => [key, out?.date, out?.place]);

describe('otherMatches', () => {
  it('finds a truck by a place it has coming up, and gives that stop', () => {
    expect(search('dry falls')).toEqual([['Rover', '2026-12-30', 'Dry Falls Brewing']]);
    expect(search('Hendersonville')).toEqual([['Rover', '2026-12-30', 'Dry Falls Brewing']]);
    // Some words from the truck, some from the place
    expect(search('brisket hendersonville')).toHaveLength(1);
    expect(search('taco hendersonville')).toEqual([]);
  });

  it('gives a truck found by its own words its next day out, or none', () => {
    expect(search('tacos')).toEqual([
      ["José's", '2026-12-23', 'Pub'],
      ['Quiet', undefined, undefined],
    ]);
    expect(search('joses')).toEqual([["José's", '2026-12-23', 'Pub']]);
  });

  it('keeps to the cuisine, and leaves out cards already shown', () => {
    expect(search('pub', { cuisine: 'BBQ & Southern' })).toEqual([['Rover', '2026-12-24', 'Pub']]);
    expect(search('', { cuisine: 'Mexican & Latin', shown: ['Quiet'] })).toEqual([
      ["José's", '2026-12-23', 'Pub'],
    ]);
  });
});
