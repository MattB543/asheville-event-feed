import { describe, expect, it } from 'vitest';
import type { FoodTruck, TruckStop } from '@/lib/food-trucks/types';
import { isRareVisit, nextVisits, rareTrucks } from './rare';

const truck = (key: string, rare?: string) => ({ key, name: key, rare }) as unknown as FoodTruck;
const ASHEVILLE = { lat: 35.5867, lng: -82.57064 };
const DILLSBORO = { lat: 35.36902, lng: -83.24976 };
const HENDERSONVILLE = { lat: 35.31111, lng: -82.45994 };

const stop = (
  truckKey: string,
  date: string,
  point: { lat: number | null; lng: number | null } = ASHEVILLE,
  start: string | null = '12:00',
  end: string | null = '15:00'
): TruckStop => ({
  truckKey,
  truckName: truckKey,
  date,
  start,
  end,
  place: { key: null, name: 'Pub', address: null, town: null, ...point },
  sources: [],
});

const TODAY = '2026-12-20';
const now = (time: string) => ({ date: TODAY, time });
const tampa = truck('tampa', 'Usually in Dillsboro');
const rare = (stops: TruckStop[], trucks = [tampa]) =>
  rareTrucks({ trucks, stops, updatedAt: null, logos: {} }, TODAY);

describe('rareTrucks', () => {
  it('keeps only marked trucks, with their stops within 15 miles', () => {
    const visit = stop('tampa', '2026-12-26');
    const home = stop('tampa', '2026-12-27', DILLSBORO);
    const common = stop('common', '2026-12-26');
    const found = rare(
      [
        visit,
        home,
        common,
        stop('tampa', '2026-12-28', HENDERSONVILLE),
        stop('tampa', '2026-12-29', { lat: null, lng: null }),
      ],
      [tampa, truck('common')]
    );
    expect([...found]).toEqual([['tampa', [visit]]]);
    expect([visit, home, common].map((entry) => isRareVisit(found, entry))).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('drops a truck that is here more than 3 days in the next 30', () => {
    const three = ['2026-12-21', '2026-12-28', '2027-01-18'].map((date) => stop('tampa', date));
    // A second shift that day, last night, and a day past the 30
    const more = [
      stop('tampa', '2026-12-21', ASHEVILLE, '17:00', '20:00'),
      stop('tampa', '2026-12-19', ASHEVILLE, '20:00', '01:00'),
      stop('tampa', '2027-01-19'),
    ];
    expect(rare([...three, ...more]).has('tampa')).toBe(true);
    expect(rare([...three, stop('tampa', '2026-12-30')]).has('tampa')).toBe(false);
    // Busy at home doesn't count
    expect(rare([...three, stop('tampa', '2026-12-30', DILLSBORO)]).has('tampa')).toBe(true);
  });
});

describe('nextVisits', () => {
  const other = truck('other', 'From Tryon');
  const trucks = [tampa, other, truck('away', 'Seldom out')];
  const visits = (stops: TruckStop[], time: string) =>
    nextVisits(trucks, rare(stops, trucks), now(time)).map((visit) => [
      visit.truck.key,
      visit.stop.date,
      visit.also,
    ]);

  it("gives each truck's next stop, soonest first, and the day it's back", () => {
    const stops = [
      stop('tampa', '2026-12-20'),
      stop('other', '2026-12-26'),
      stop('tampa', '2026-12-27'),
      stop('tampa', '2026-12-27', ASHEVILLE, '17:00', '20:00'),
    ];
    expect(visits(stops, '14:00')).toEqual([
      ['tampa', '2026-12-20', '2026-12-27'],
      ['other', '2026-12-26', null],
    ]);
    // Today's is over
    expect(visits(stops, '15:00')).toEqual([
      ['other', '2026-12-26', null],
      ['tampa', '2026-12-27', null],
    ]);
  });
});
