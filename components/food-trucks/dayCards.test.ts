import { describe, expect, it } from 'vitest';
import type { FoodTruck, TruckStop } from '@/lib/food-trucks/types';
import { dayCards, leadVisit, visitStatus, type Visit } from './dayCards';
import { planDay } from './dayPlan';
import { foodPicture } from './food';

const at = (date: string, time: string) => ({ date, time });
const visit = (extra: Partial<Visit> = {}): Visit => ({
  truckKey: 'rover',
  date: '2026-12-18',
  start: '16:00',
  end: '20:00',
  place: { key: null, name: 'Pub', address: null, town: null, lat: 35.6, lng: -82.55 },
  isStop: true,
  rare: false,
  sources: [],
  ...extra,
});
const status = (extra: Partial<Visit>, time: string, holiday = false) =>
  visitStatus(visit(extra), at('2026-12-18', time), holiday);

describe('visitStatus', () => {
  it('counts down the last hour', () => {
    expect(status({}, '17:00')).toMatchObject({ state: 'open', label: 'Open till 8 PM' });
    expect(status({}, '19:15')).toMatchObject({ state: 'closing', label: 'Closes in 45 min' });
  });

  it('counts past midnight', () => {
    expect(status({ start: '22:00', end: '00:15' }, '23:30')).toMatchObject({ state: 'closing' });
    expect(status({ start: '22:00', end: '02:00' }, '23:00')).toMatchObject({ state: 'open' });
    // Last night's, still on
    const late = visitStatus(
      visit({ date: '2026-12-17', start: '22:00', end: '01:00' }),
      at('2026-12-18', '00:30'),
      false
    );
    expect(late).toMatchObject({ state: 'closing', label: 'Closes in 30 min' });
  });

  it('says when it opens, when it was, and when nobody posted a time', () => {
    expect(status({}, '12:00')).toEqual({ state: 'later', label: 'Opens 4 PM' });
    expect(status({}, '20:00')).toEqual({ state: 'done', label: 'Done for today' });
    expect(status({ start: null, end: null }, '12:00')).toEqual({
      state: 'unknown',
      label: 'Time not listed',
    });
    expect(status({ date: '2026-12-19' }, '12:00')).toEqual({ state: 'later', label: '4-8 PM' });
  });

  it("doesn't say it opens later once it has, when nobody posted an end", () => {
    expect(status({ end: null }, '15:00')).toEqual({ state: 'later', label: 'Opens 4 PM' });
    expect(status({ end: null }, '20:30')).toEqual({ state: 'unknown', label: 'From 4 PM' });
    expect(status({ start: null }, '12:00')).toEqual({ state: 'unknown', label: 'Until 8 PM' });
  });

  it("doesn't trust a usual spot's hours on a holiday, but does a posted stop", () => {
    expect(status({ isStop: false }, '17:00', true)).toMatchObject({ state: 'unconfirmed' });
    expect(status({}, '17:00', true)).toMatchObject({ state: 'open' });
  });
});

describe('dayCards', () => {
  const stop = (place: string, lat: number, start = '16:00'): TruckStop => ({
    truckKey: 'rover',
    truckName: 'Rover',
    date: '2026-12-18',
    start,
    end: '20:00',
    place: { key: place, name: place, address: null, town: null, lat, lng: -82.55 },
    sources: [],
  });
  const rover = {
    key: 'rover',
    name: 'Rover',
    category: 'BBQ & Southern',
    usualSpot: null,
  } as unknown as FoodTruck;
  const cardsOn = (stops: TruckStop[]) =>
    dayCards(
      planDay(
        { trucks: [rover], stops, updatedAt: null, logos: {}, reviews: {} },
        '2026-12-18',
        at('2026-12-18', '12:00')
      ),
      new Map([['rover', rover]]),
      new Map()
    );

  it('makes one card for a truck at two places, led by the nearer', () => {
    const cards = cardsOn([stop('Far', 35.9), stop('Near', 35.61)]);
    expect(cards).toHaveLength(1);
    expect(
      leadVisit(cards[0], [35.6, -82.55], at('2026-12-18', '12:00'), false).visit.place.name
    ).toBe('Near');
  });

  it('leads with a farther place still to come over a nearer one that is done', () => {
    const [card] = cardsOn([
      stop('Far', 35.9, '17:00'),
      { ...stop('Near', 35.61), end: '13:00', start: '11:00' },
    ]);
    expect(leadVisit(card, [35.6, -82.55], at('2026-12-18', '14:00'), false).visit.place.name).toBe(
      'Far'
    );
  });

  it('leads with a posted stop over usual hours nobody has confirmed for a holiday', () => {
    const home = {
      ...rover,
      usualSpot: {
        name: 'Home',
        address: null,
        town: null,
        lat: 35.6,
        lng: -82.55,
        hours: [{ day: 5, open: '11:00', close: '14:00' }],
        sourceUrl: '',
        checkedOn: '2026-12-01',
      },
    } as FoodTruck;
    const plan = planDay(
      {
        trucks: [home],
        stops: [{ ...stop('Far', 35.9), date: '2026-12-25' }],
        updatedAt: null,
        logos: {},
        reviews: {},
      },
      '2026-12-25',
      at('2026-12-18', '12:00')
    );
    const [card] = dayCards(plan, new Map([['rover', home]]), new Map());
    expect(card.visits).toHaveLength(2);
    expect(leadVisit(card, [35.6, -82.55], at('2026-12-18', '12:00'), true)).toMatchObject({
      visit: { place: { name: 'Far' } },
      state: 'later',
    });
  });

  it('leads with a farther place serving now over a nearer one that opens later', () => {
    const [card] = cardsOn([stop('Far', 35.9, '11:00'), stop('Near', 35.61, '17:00')]);
    const lead = (time: string) => leadVisit(card, [35.6, -82.55], at('2026-12-18', time), false);
    expect(lead('14:00')).toMatchObject({ visit: { place: { name: 'Far' } }, state: 'open' });
    // Both open: the nearer
    expect(lead('18:00').visit.place.name).toBe('Near');
  });
});

describe('foodPicture', () => {
  it('picks the first food the blurb names, else the cuisine', () => {
    expect(foodPicture('Cuban sandwiches, fritas and empanadas', 'Caribbean & African')).toContain(
      'sandwich'
    );
    expect(foodPicture('Filipino BBQ skewers, lumpia and adobo', 'Asian & Indian')).toContain(
      'skewer'
    );
    expect(foodPicture('Tacos, burritos, birria ramen', 'Mexican & Latin')).toContain('taco');
    expect(foodPicture('Mexican food', 'Mexican & Latin')).toContain('taco');
    expect(foodPicture(null, 'Everything else')).toContain('fork-knife');
  });
});
