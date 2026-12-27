import { describe, expect, it } from 'vitest';
import type { FoodTruck, TruckCategory, TruckStop, UsualSpot } from '@/lib/food-trucks/types';
import type { DayCard, Visit } from './dayCards';
import { daysOut, findCard, otherMatches, searchWords } from './search';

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

const spot = (extra: Partial<UsualSpot>): UsualSpot => ({
  name: 'Lot',
  address: null,
  town: 'Fletcher',
  lat: null,
  lng: null,
  hours: [],
  sourceUrl: '',
  checkedOn: '',
  ...extra,
});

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
  truck('Parked', {
    category: 'Coffee & Drinks',
    serves: 'Espresso',
    usualSpot: spot({ hours: [{ day: 5, open: '08:00', close: '14:00' }] }),
  }),
  truck('Unknown hours', {
    category: 'Coffee & Drinks',
    serves: 'Cocoa',
    usualSpot: spot({ town: 'Arden' }),
  }),
];
const stops = [
  stop("José's", '2026-12-22', 'Dry Falls Brewing', 'Hendersonville'),
  stop("José's", '2026-12-23', 'Pub'),
  stop('Rover', '2026-12-24', 'Pub'),
  stop('Rover', '2026-12-30', 'Dry Falls Brewing', 'Hendersonville'),
  // Not in the directory
  { ...stop('', '2027-01-12', 'Taproom', 'Marshall'), truckKey: null, truckName: 'Taco Bus' },
  { ...stop('', '2027-01-19', 'Taproom', 'Marshall'), truckKey: null, truckName: 'Taco Bus' },
];
const data = { trucks, stops, updatedAt: null, logos: {}, reviews: {} };
const byKey = new Map(trucks.map((t) => [t.key, t]));
// The first stop is over
const upcoming = daysOut(data, byKey, new Map(), [35.6, -82.55], {
  date: '2026-12-22',
  time: '21:00',
});
const search = (
  query: string,
  { cuisine = null, shown = [] }: { cuisine?: TruckCategory | null; shown?: string[] } = {}
) =>
  otherMatches({
    data,
    shown: new Set(shown),
    words: searchWords(query),
    cuisine,
    upcoming,
  }).map(({ name, out }) => [name, out?.date, out?.place.name]);

describe('daysOut', () => {
  const on = (key: string) => upcoming.get(key)?.map(({ date }) => date);

  it('has the days to come, without what is over', () => {
    expect(on("José's")).toEqual(['2026-12-23']);
    expect(on('Taco Bus')).toEqual(['2027-01-12', '2027-01-19']);
  });

  it("skips a holiday's usual hours, and finds them on days nobody posted", () => {
    // Open Fridays: Christmas and New Year's Day come first
    expect(on('Parked')?.slice(0, 2)).toEqual(['2027-01-08', '2027-01-15']);
  });
});

describe('findCard', () => {
  const visit = (place: string) => ({ place: stop('Rover', '', place).place }) as Visit;
  const card = {
    key: 'Rover',
    name: 'Rover',
    truck: truck('Rover', { serves: 'Brisket', usualSpot: spot({}) }),
    visits: [visit('Taproom'), visit('Dry Falls Brewing')],
  } as unknown as DayCard;
  const found = (query: string) =>
    findCard(card, searchWords(query))?.visits.map(({ place }) => place.name);

  it('keeps every visit when the truck matches, and only the matching ones when a place does', () => {
    expect(found('')).toHaveLength(2);
    expect(found('brisket')).toEqual(['Taproom', 'Dry Falls Brewing']);
    expect(found('dry falls')).toEqual(['Dry Falls Brewing']);
    expect(found('brisket taproom')).toEqual(['Taproom']);
    expect(found('zzz')).toBeUndefined();
  });

  it("doesn't match a day the truck is somewhere else by its usual spot", () => {
    expect(found('fletcher')).toBeUndefined();
  });
});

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
      ['Taco Bus', '2027-01-12', 'Taproom'],
    ]);
    expect(search('joses')).toEqual([["José's", '2026-12-23', 'Pub']]);
  });

  it('finds a truck by its usual spot, with its next day there or without one', () => {
    expect(search('fletcher')).toEqual([['Parked', '2027-01-08', 'Lot']]);
    expect(search('arden')).toEqual([['Unknown hours', undefined, undefined]]);
  });

  it("finds a truck that isn't in the directory by its name or place, once", () => {
    expect(search('taco bus')).toEqual([['Taco Bus', '2027-01-12', 'Taproom']]);
    expect(search('marshall')).toEqual([['Taco Bus', '2027-01-12', 'Taproom']]);
    expect(search('taco bus', { shown: ['Taco Bus'] })).toEqual([]);
    expect(search('taco bus', { cuisine: 'BBQ & Southern' })).toEqual([]);
  });

  it('keeps to the cuisine, and leaves out cards already shown', () => {
    expect(search('pub', { cuisine: 'BBQ & Southern' })).toEqual([['Rover', '2026-12-24', 'Pub']]);
    expect(search('', { cuisine: 'Mexican & Latin', shown: ['Quiet'] })).toEqual([
      ["José's", '2026-12-23', 'Pub'],
    ]);
  });
});
