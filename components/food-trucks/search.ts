import { addDays, type EasternNow } from '@/lib/food-trucks/hours';
import type { FoodTruck, FoodTrucksData, TruckCategory, TruckStop } from '@/lib/food-trucks/types';
import { cardName, dayCards, rankVisits, type DayCard, type Point } from './dayCards';
import { planDay } from './dayPlan';
import type { RareTrucks } from './rare';

/** A day a truck is out, and where */
export interface NextOut {
  date: string;
  place: TruckStop['place'];
}

/**
 * Each truck's days out, soonest first: by key, or by name when it isn't in the directory. Leaves
 * out what's over, and usual hours on a holiday.
 */
export function daysOut(
  data: FoodTrucksData,
  trucksByKey: Map<string, FoodTruck>,
  rare: RareTrucks,
  from: Point,
  now: EasternNow
): Map<string, NextOut[]> {
  // Past the last stop there are still weekly hours to come, two weeks on when a holiday falls on
  // the first
  const until = data.stops.reduce(
    (last, { date }) => (date > last ? date : last),
    addDays(now.date, 14)
  );
  const days = new Map<string, NextOut[]>();
  for (let date = now.date; date <= until; date = addDays(date, 1)) {
    const plan = planDay(data, date, now);
    for (const card of dayCards(plan, trucksByKey, rare)) {
      // By truck, since the two that share a card can be out on different days
      for (const { visit, state } of rankVisits(card, from, now, plan.holiday)) {
        if (state === 'done' || state === 'unconfirmed') continue;
        const key = visit.truckKey ?? card.name;
        days.set(key, [...(days.get(key) ?? []), { date, place: visit.place }]);
      }
    }
  }
  return days;
}

/** A row in the list of trucks */
export interface TruckRow {
  name: string;
  /** Null for a truck that isn't in the directory */
  truck: FoodTruck | null;
  /** Without it, nobody has posted where the truck is next */
  out?: NextOut;
}

/** Lowercase, without accents or apostrophes, so "joses" finds "José's" */
const searchable = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\p{M}'’]/gu, '')
    .toLowerCase();

export const searchWords = (query: string) => searchable(query).split(/\s+/).filter(Boolean);

/** Every word has to appear somewhere; "tacos" also finds "taco" */
function matches(parts: (string | null | undefined)[], words: string[]): boolean {
  const text = searchable(parts.join(' '));
  return words.every(
    (word) =>
      text.includes(word) ||
      (word.length >= 4 && word.endsWith('s') && text.includes(word.slice(0, -1)))
  );
}

const truckText = (truck: FoodTruck | null, name: string) => [
  name,
  ...(truck?.aliases ?? []),
  truck?.category,
  truck?.serves,
];
const placeText = ({ name, town, address }: Omit<TruckStop['place'], 'key'>) => [
  name,
  town ?? address,
];
/**
 * The day's card, if it matches. One that matches only by where the truck is keeps just those
 * visits, so a search for a brewery never leads with the truck's other stop.
 */
export function findCard(card: DayCard, words: string[]): DayCard | null {
  const own = truckText(card.truck, card.name);
  if (matches(own, words)) return card;
  const visits = card.visits.filter(({ place }) => matches([...own, ...placeText(place)], words));
  return visits.length > 0 ? { ...card, visits } : null;
}

/**
 * The trucks a search finds beyond the day's own cards. One that matches by itself comes with its
 * next day out; one that matches only by where it will be, with that day.
 */
export function otherMatches({
  data,
  shown,
  words,
  cuisine,
  upcoming,
}: {
  data: FoodTrucksData;
  /** Keys of the cards already on the page */
  shown: Set<string>;
  words: string[];
  cuisine: TruckCategory | null;
  /** From `daysOut` */
  upcoming: Map<string, NextOut[]>;
}): TruckRow[] {
  const unlisted = new Set(data.stops.filter((s) => !s.truckKey).map((s) => cardName(s.truckName)));
  const trucks = [
    ...data.trucks.map((truck) => ({ key: truck.key, name: truck.name, truck })),
    ...[...unlisted].map((name) => ({ key: name, name, truck: null })),
  ];
  return trucks.flatMap(({ key, name, truck }): TruckRow[] => {
    if (shown.has(cardName(name))) return [];
    if (cuisine && (truck?.category ?? 'Everything else') !== cuisine) return [];
    const own = truckText(truck, name);
    const outs = upcoming.get(key) ?? [];
    const row = { name, truck, out: outs[0] };
    // One that isn't in the directory is only worth a row for a stop it has coming up
    if (matches(own, words)) return truck || row.out ? [row] : [];
    const out = outs.find(({ place }) => matches([...own, ...placeText(place)], words));
    if (out) return [{ ...row, out }];
    // Its usual spot, with no hours listed there
    const spot = truck?.usualSpot;
    return spot && matches([...own, ...placeText(spot)], words) ? [row] : [];
  });
}
