import { describe, expect, it } from 'vitest';
import { FOOD_TRUCK_PLACES, FOOD_TRUCKS } from './directory';
import { placeMatcher, truckMatcher } from './match';
import { TRUCK_SOURCES } from './sources/trucks';
import { VENUE_SOURCES } from './sources/venues';

const SOURCES = [...VENUE_SOURCES, ...TRUCK_SOURCES];

describe('the committed food truck data', () => {
  it('gives every name and key to one truck or place', () => {
    expect(() => truckMatcher(FOOD_TRUCKS)).not.toThrow();
    expect(() => placeMatcher(FOOD_TRUCK_PLACES)).not.toThrow();
  });

  it('has hours the page can compare', () => {
    const bad = FOOD_TRUCKS.flatMap((truck) => truck.usualSpot?.hours ?? []).filter(
      ({ day, open, close }) =>
        ![0, 1, 2, 3, 4, 5, 6].includes(day) ||
        ![open, close].every((time) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    );
    expect(bad).toEqual([]);
  });

  it('has every truck and place the sources name, and one source per key', () => {
    const trucks = new Set(FOOD_TRUCKS.map((truck) => truck.key));
    const places = new Set(FOOD_TRUCK_PLACES.map((place) => place.key));
    const missing = SOURCES.flatMap(({ truckKey, placeKey }) => [
      ...(truckKey && !trucks.has(truckKey) ? [truckKey] : []),
      ...(placeKey && !places.has(placeKey) ? [placeKey] : []),
    ]);
    expect(missing).toEqual([]);
    expect(new Set(SOURCES.map((source) => source.key)).size).toBe(SOURCES.length);
  });
});
