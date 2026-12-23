import {
  addDays,
  isOver,
  isStopOpenNow,
  weekdayOf,
  type EasternNow,
} from '@/lib/food-trucks/hours';
import type { FoodTruck, TruckCategory, TruckStop } from '@/lib/food-trucks/types';
import type { DayPlan } from './dayPlan';
import { formatHours, formatTime } from './format';
import { isRareVisit, type RareTrucks } from './rare';

export type Point = [number, number];

/** One place a truck is at on the day: a stop, or a stretch of hours at its usual spot */
export interface Visit {
  /** Null for a truck that isn't in the directory */
  truckKey: string | null;
  date: string;
  start: string | null;
  end: string | null;
  place: TruckStop['place'];
  /** False at the usual spot */
  isStop: boolean;
  rare: boolean;
  sources: TruckStop['sources'];
}

/** A truck on the day, with every place it's at */
export interface DayCard {
  key: string;
  name: string;
  truck: FoodTruck | null;
  category: TruckCategory;
  visits: Visit[];
}

/** 'unconfirmed': usual hours on a holiday, when nobody has said the truck will be there */
export type VisitState = 'open' | 'closing' | 'later' | 'unknown' | 'unconfirmed' | 'done';

/** A truck's card. A second truck of the same business ("Master BBQ (RAD Brewing)") shares it. */
export const cardName = (name: string) => name.replace(/\s*\([^)]*\)$/, '');

/** A truck with nowhere to be, for its popup */
export const truckCard = (truck: FoodTruck): DayCard => ({
  key: truck.key,
  name: truck.name,
  truck,
  category: truck.category,
  visits: [],
});

/** One card per truck: a truck at two places that day is one card, not two */
export function dayCards(plan: DayPlan, trucksByKey: Map<string, FoodTruck>, rare: RareTrucks) {
  const cards = new Map<string, DayCard>();
  const add = (key: string, name: string, truck: FoodTruck | null, visit: Visit) => {
    const card = cards.get(key);
    if (card) card.visits.push(visit);
    else {
      const category = truck?.category ?? 'Everything else';
      cards.set(key, { key, name, truck, category, visits: [visit] });
    }
  };
  for (const { stops } of plan.places) {
    for (const stop of stops) {
      const truck = (stop.truckKey && trucksByKey.get(stop.truckKey)) || null;
      const name = cardName(truck?.name ?? stop.truckName);
      add(name, name, truck, {
        truckKey: stop.truckKey,
        date: stop.date,
        start: stop.start,
        end: stop.end,
        place: stop.place,
        isStop: true,
        rare: isRareVisit(rare, stop),
        sources: stop.sources,
      });
    }
  }
  const weekday = weekdayOf(plan.date);
  for (const { truck, spot, periods } of plan.spots) {
    for (const period of periods) {
      add(cardName(truck.name), cardName(truck.name), truck, {
        truckKey: truck.key,
        // Today's list also has last night's hours that run past midnight
        date: period.day === weekday ? plan.date : addDays(plan.date, -1),
        start: period.open,
        end: period.close,
        place: { key: null, ...spot },
        isStop: false,
        rare: false,
        sources: [],
      });
    }
  }
  return [...cards.values()];
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** Where a visit stands at `now`, in the words its card shows */
export function visitStatus(
  visit: Visit,
  now: EasternNow,
  holiday: boolean
): { state: VisitState; label: string; minutesLeft?: number } {
  const hours = formatHours(visit.start, visit.end);
  // A usual spot's posted hours often don't hold on a holiday
  if (holiday && !visit.isStop) return { state: 'unconfirmed', label: 'Holiday: check first' };
  if (visit.date > now.date) return { state: 'later', label: hours ?? 'Time not listed' };
  if (isStopOpenNow(visit, now)) {
    // Past midnight the end is tomorrow's clock
    const end =
      minutes(visit.end!) + (visit.end! <= visit.start! && visit.date === now.date ? 1440 : 0);
    const left = end - minutes(now.time);
    return left <= 60
      ? { state: 'closing', label: `Closes in ${left} min`, minutesLeft: left }
      : { state: 'open', label: `Open till ${formatTime(visit.end!)}`, minutesLeft: left };
  }
  if (isOver(visit, now)) return { state: 'done', label: 'Done for today' };
  // Begun with no end posted, or no start posted: nobody can say whether it's serving
  if (!visit.start || visit.start <= now.time) {
    return { state: 'unknown', label: hours ?? 'Time not listed' };
  }
  return { state: 'later', label: `Opens ${formatTime(visit.start)}` };
}

/** 135 -> 'Closes in 2 hr 15 min': where the closing time is already shown beside it */
export function closesIn(minutesLeft: number): string {
  const hours = Math.floor(minutesLeft / 60);
  const rest = minutesLeft % 60;
  return `Closes in ${[hours && `${hours} hr`, rest && `${rest} min`].filter(Boolean).join(' ')}`;
}

export const isServing = (state: VisitState) => state === 'open' || state === 'closing';

/** Miles between two points, as the crow flies */
export function milesBetween(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLng = (b[1] - a[1]) * rad;
  const x =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(x));
}

export const visitMiles = ({ place }: Visit, from: Point) =>
  place.lat === null || place.lng === null ? null : milesBetween(from, [place.lat, place.lng]);

/** '0.8 mi', '13 mi' */
export const formatMiles = (miles: number) =>
  miles < 10 ? `${miles.toFixed(1)} mi` : `${Math.round(miles)} mi`;

const RANK: Record<VisitState, number> = {
  open: 0,
  closing: 0,
  later: 1,
  unknown: 1,
  unconfirmed: 2,
  done: 3,
};

/** A card's visits, the most useful first: serving now, still to come, over; each nearest first */
export function rankVisits(card: DayCard, from: Point, now: EasternNow, holiday: boolean) {
  return card.visits
    .map((visit) => ({
      visit,
      miles: visitMiles(visit, from),
      ...visitStatus(visit, now, holiday),
    }))
    .sort((a, b) => RANK[a.state] - RANK[b.state] || (a.miles ?? Infinity) - (b.miles ?? Infinity));
}

/** The visit a card leads with */
export const leadVisit = (...args: Parameters<typeof rankVisits>) => rankVisits(...args)[0];
