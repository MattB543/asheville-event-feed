import { describe, expect, it } from 'vitest';
import type { FoodTruck, FoodTrucksData, OpenHours, TruckStop } from '@/lib/food-trucks/types';
import { mapPoints, periodsText, planDay, spotStatus } from './dayPlan';
import type { RareTrucks } from './rare';

// 2026-12-18 is a Friday
const truck = (key: string, hours: OpenHours[], closed?: { from: string; to: string }[]) =>
  ({
    key,
    name: key,
    serves: 'Hot dogs',
    usualSpot: {
      name: `${key} lot`,
      address: null,
      town: null,
      lat: 35.6,
      lng: -82.5,
      hours,
      closed,
    },
  }) as unknown as FoodTruck;

const stop = (extra: Partial<TruckStop> = {}): TruckStop => ({
  truckKey: 'rover',
  truckName: 'Rover',
  date: '2026-12-18',
  start: '18:00',
  end: '01:00',
  place: { key: 'pub', name: 'Pub', address: null, town: null, lat: 35.5, lng: -82.6 },
  sources: [],
  ...extra,
});

const night = truck('night', [
  { day: 5, open: '22:00', close: '02:00' },
  { day: 6, open: '22:00', close: '02:00' },
]);
const lunch = truck('lunch', [{ day: 5, open: '11:00', close: '14:00' }]);
const data = (trucks: FoodTruck[], stops: TruckStop[] = []): FoodTrucksData => ({
  trucks,
  stops,
  updatedAt: null,
});
const at = (date: string, time: string) => ({ date, time });
const spotsAt = (trucks: FoodTruck[], date: string, time: string) => {
  const now = at(date, time);
  const plan = planDay(data(trucks), date, now);
  return plan.spots.map((spot) => [
    spot.truck.key,
    periodsText(spot.periods),
    spotStatus(spot, plan, now),
  ]);
};

describe('after midnight', () => {
  it('keeps a usual spot open from last night, until it closes', () => {
    // Saturday, with hours of its own later
    expect(spotsAt([night], '2026-12-19', '00:30')).toEqual([['night', '10 PM–2 AM', 'open']]);
    expect(spotsAt([night], '2026-12-19', '02:00')).toEqual([['night', '10 PM–2 AM', null]]);
    // Sunday, with none
    expect(spotsAt([night], '2026-12-20', '01:59')).toEqual([['night', '10 PM–2 AM', 'open']]);
    expect(spotsAt([night], '2026-12-20', '02:00')).toEqual([]);
  });

  it('leaves out a spot that was on a break last night', () => {
    const closed = truck('night', night.usualSpot!.hours, [
      { from: '2026-12-19', to: '2026-12-19' },
    ]);
    expect(spotsAt([closed], '2026-12-20', '00:30')).toEqual([]);
  });

  it('keeps a dated stop from last night, only today and only until it ends', () => {
    const stops = [stop(), stop({ truckName: 'Early', truckKey: null, end: '23:00' })];
    const names = (date: string, time: string) =>
      planDay(data([], stops), date, at('2026-12-19', time)).places.flatMap((place) =>
        place.stops.map(({ truckName }) => truckName)
      );
    expect(names('2026-12-19', '00:59')).toEqual(['Rover']);
    expect(names('2026-12-19', '01:00')).toEqual([]);
    expect(names('2026-12-20', '00:30')).toEqual([]);
  });
});

describe('spotStatus', () => {
  it('is over once every period has ended', () => {
    const twice = truck('twice', [
      ...lunch.usualSpot!.hours,
      { day: 5, open: '17:00', close: '20:00' },
    ]);
    expect(spotsAt([lunch, twice], '2026-12-18', '15:00').map((spot) => spot[2])).toEqual([
      'over',
      null,
    ]);
    expect(spotsAt([twice], '2026-12-18', '20:00')[0][2]).toBe('over');
  });

  it('says nothing about another day', () => {
    const now = at('2026-12-18', '12:00');
    const plan = planDay(data([lunch]), '2026-12-25', now);
    expect(spotStatus(plan.spots[0], plan, now)).toBeNull();
  });
});

describe('truckCount', () => {
  const counts = (date: string, visits: TruckStop[]) => {
    const plan = planDay(data([night, lunch], visits), date, at('2026-12-17', '12:00'));
    return [plan.truckCount, plan.stopCount];
  };

  it('counts a truck once when it makes a stop and is at its usual spot the same day', () => {
    const early = stop({ truckKey: 'night', start: '12:00', end: '15:00' });
    expect(counts('2026-12-18', [stop(), early])).toEqual([3, 2]);
  });

  it('leaves usual spots out on a holiday', () => {
    expect(counts('2026-12-25', [stop({ date: '2026-12-25' })])).toEqual([1, 1]);
  });
});

describe('mapPoints', () => {
  const trucks = [night, lunch, { ...lunch, key: 'rover', usualSpot: null } as FoodTruck];
  const byKey = new Map(trucks.map((entry) => [entry.key, entry]));
  const visit = (date: string) => stop({ date });
  const pointsOn = (date: string, visits = [visit(date)], rare: RareTrucks = new Map()) =>
    mapPoints(planDay(data(trucks, visits), date, at('2026-12-17', '12:00')), byKey, rare);

  it('says what each truck serves, and trucks at one spot share a pin', () => {
    expect(pointsOn('2026-12-18')).toMatchObject([
      { name: 'Pub', hasStop: true, trucks: [{ name: 'Rover', serves: 'Hot dogs' }] },
      { hasStop: false, trucks: [{ name: 'lunch', serves: 'Hot dogs' }, { name: 'night' }] },
    ]);
  });

  it('marks the pin of a rare truck on a visit', () => {
    const visits = [visit('2026-12-18')];
    const points = pointsOn('2026-12-18', visits, new Map([['rover', visits]]));
    expect(points.map((point) => point.rare)).toEqual([true, false]);
  });

  it('leaves usual spots off on a holiday', () => {
    expect(pointsOn('2026-12-25').map((point) => point.name)).toEqual(['Pub']);
  });
});
