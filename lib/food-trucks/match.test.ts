import { describe, expect, it } from 'vitest';
import { normalizeName, normalizeStreet, placeMatcher, truckMatcher } from './match';
import type { FoodTruck, Place } from './types';

const truck = (key: string, name: string, aliases: string[] = []) =>
  ({ key, name, aliases }) as unknown as FoodTruck;
const place = (key: string, name: string, address: string, town = 'Asheville') =>
  ({ key, name, aliases: [], address, town, lat: 0, lng: 0, url: null }) as Place;

describe('normalizeName', () => {
  it.each([
    ['The Café Olé Food Truck, LLC', 'cafe ole'],
    ["Mama's Tacos", 'mamas tacos'],
    ['Mama’s  TACOS (foodtruck)', 'mamas tacos'],
    ['Smoke & Fire', 'smoke and fire'],
    ['Smoke and Fire Food Trucks', 'smoke and fire'],
    ['D.O.G.S. L.L.C.', 'dogs'],
    ['Theo’s', 'theos'],
    ['The Food Truck', 'the food truck'],
  ])('%s', (name, normalized) => {
    expect(normalizeName(name)).toBe(normalized);
  });
});

describe('truckMatcher', () => {
  const match = truckMatcher([
    truck('el-kimchi', 'El Kimchi', ['Elkimchi']),
    truck('smash', 'The Smash Truck Co'),
  ]);

  it('matches names and aliases, and nothing merely similar', () => {
    expect(match('EL KIMCHI food truck')?.key).toBe('el-kimchi');
    expect(match('ElKimchi')?.key).toBe('el-kimchi');
    expect(match('El Kimchee')).toBeNull();
    expect(match('El Kimchi + Friends')).toBeNull();
    expect(match('')).toBeNull();
  });

  it('refuses a directory where a name or key means two trucks', () => {
    expect(() => truckMatcher([truck('a', 'Taco Bus'), truck('b', 'B', ['The Taco Bus'])])).toThrow(
      '"a" and "b" are both called "taco bus"'
    );
    expect(() => truckMatcher([truck('a', 'One'), truck('a', 'Two')])).toThrow('the key "a"');
    expect(() => truckMatcher([truck('a', 'Taco Bus', ['TACO BUS'])])).not.toThrow();
  });
});

describe('placeMatcher', () => {
  const match = placeMatcher([
    place('highland', 'Highland Brewing', '12 Old Charlotte Highway, Suite 200, Asheville, NC'),
    place('main-weaverville', 'Weaver Taproom', '12 North Main Street', 'Weaverville'),
    place('main-marshall', 'Marshall Taproom', '12 N Main St', 'Marshall'),
    place('mill-a', 'Mill A', '5 Mill Rd'),
    place('mill-b', 'Mill B', '5 Mill Road'),
  ]);

  it('matches by name', () => {
    expect(match({ name: 'highland brewing', address: '1 Elsewhere Ave' })?.key).toBe('highland');
  });

  it('believes the address when it is another place’s', () => {
    expect(match({ name: 'Highland Brewing', address: '12 N Main St, Marshall' })?.key).toBe(
      'main-marshall'
    );
    expect(match({ name: 'Mill A', address: '5 Mill Rd' })?.key).toBe('mill-a');
  });

  it.each([
    '12 Old Charlotte Hwy',
    '12 Old Charlotte Hwy., Asheville, NC 28803, USA',
    '12 Old Charlotte Highway Suite 200 Asheville NC',
  ])('matches an address in either field: %s', (address) => {
    expect(match({ address })?.key).toBe('highland');
    expect(match({ name: address })?.key).toBe('highland');
  });

  it('uses the town to tell two main streets apart', () => {
    expect(match({ address: '12 N. Main St, Marshall, NC' })?.key).toBe('main-marshall');
    expect(match({ address: '12 N. Main St, Hendersonville, NC' })).toBeNull();
    expect(match({ address: '12 N. Main St' })).toBeNull();
  });

  it('leaves the rest alone', () => {
    expect(match({ address: '5 Mill Rd, Asheville' })).toBeNull(); // Two places there
    expect(match({ address: '120 Old Charlotte Hwy' })).toBeNull();
    expect(match({ name: 'Some Other Bar', address: '12 Old Charlotte Hwy' })).toBeNull();
    expect(match({ address: 'Old Charlotte Hwy' })).toBeNull();
    expect(match({})).toBeNull();
  });

  it('reads a street', () => {
    expect(normalizeStreet('20B South Lexington Avenue, Asheville')).toBe('20b s lexington ave');
    expect(normalizeStreet('Pack Square')).toBeNull();
  });
});
