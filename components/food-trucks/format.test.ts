import { describe, expect, it } from 'vitest';
import type { FoodTruck } from '@/lib/food-trucks/types';
import { addressLine, dayName, directionsUrl, formatHours, usualPlace } from './format';

const place = (extra: object) => ({
  key: null,
  name: 'The lot',
  address: null,
  town: null,
  lat: null,
  lng: null,
  ...extra,
});
const destination = (extra: object) =>
  new URL(directionsUrl(place(extra))).searchParams.get('destination');

describe('formatHours', () => {
  it.each([
    ['16:00', '20:00', '4-8 PM'],
    ['22:00', '02:00', '10 PM-2 AM'],
    ['00:00', '00:00', 'All day'],
    // A calendar entry saved without an end
    ['16:00', '16:00', 'From 4 PM'],
    ['16:00', null, 'From 4 PM'],
    [null, '20:00', 'Until 8 PM'],
    [null, null, null],
  ])('%s to %s is %s', (start, end, text) => {
    expect(formatHours(start, end)).toBe(text);
  });
});

it('names today and tomorrow', () => {
  const days = ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'];
  expect(days.map((date) => dayName(date, '2026-12-31'))).toEqual([
    'Today',
    'Today',
    'Tomorrow',
    'Saturday, January 2',
  ]);
});

describe('usualPlace', () => {
  const at = (name: string, address: string | null, town: string | null) =>
    usualPlace({ name: 'Agus', usualSpot: { name, address, town } } as FoodTruck);

  it('names the spot and its town, or the address when the spot has only the truck’s name', () => {
    expect(at('Zip N Slip', '10725 US 23 Hwy', 'Mars Hill')).toBe('Zip N Slip, Mars Hill');
    expect(at('The pub', '270 Depot St', 'Asheville')).toBe('The pub');
    expect(at('Agus', '4802 Sugarloaf Rd', 'Hendersonville')).toBe(
      '4802 Sugarloaf Rd, Hendersonville'
    );
    expect(at('Agus', null, null)).toBe('Agus');
    expect(usualPlace({ name: 'Agus', usualSpot: null } as FoodTruck)).toBeNull();
  });
});

describe('directionsUrl', () => {
  it('always names the town and the state', () => {
    expect(
      destination({ address: '406 W State St', town: 'Black Mountain', lat: 35, lng: -82 })
    ).toBe('406 W State St, Black Mountain, NC');
    expect(destination({ address: '1564 Asheville Rd, Waynesville' })).toBe(
      '1564 Asheville Rd, Waynesville, NC'
    );
    expect(destination({ town: 'Sylva' })).toBe('The lot, Sylva, NC');
  });

  it('leaves a full address alone', () => {
    const address = '12 Old Charlotte Hwy, Asheville, NC 28803';
    expect(destination({ address, town: 'Asheville' })).toBe(address);
    expect(destination({ address: '1 Main St, Greer, SC 29650' })).toBe(
      '1 Main St, Greer, SC 29650'
    );
  });

  it('uses the point when there is no address', () => {
    expect(destination({ town: 'Sylva', lat: 35.5, lng: -82.5 })).toBe('35.5,-82.5');
  });
});

it("adds the town to a street that only sounds like it's there", () => {
  expect(addressLine({ address: '10 Hendersonville Rd', town: 'Hendersonville' })).toBe(
    '10 Hendersonville Rd, Hendersonville'
  );
});
