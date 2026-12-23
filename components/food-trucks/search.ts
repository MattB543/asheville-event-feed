import { isOver, type EasternNow } from '@/lib/food-trucks/hours';
import type { FoodTruck, FoodTrucksData, TruckCategory, TruckStop } from '@/lib/food-trucks/types';
import { cardName, type DayCard } from './dayCards';

/** Where a truck is next */
export interface NextOut {
  date: string;
  place: string;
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
/** The truck's own words with where it usually parks, though it may be elsewhere that day */
const spotText = (truck: FoodTruck | null, name: string) => [
  ...truckText(truck, name),
  ...(truck?.usualSpot ? placeText(truck.usualSpot) : []),
];

/**
 * The day's card, if it matches. One that matches only by where the truck is keeps just those
 * visits, so a search for a brewery never leads with the truck's other stop.
 */
export function findCard(card: DayCard, words: string[]): DayCard | null {
  const own = truckText(card.truck, card.name);
  if (matches(own, words)) return card;
  const visits = card.visits.filter(({ place }) => matches([...own, ...placeText(place)], words));
  if (visits.length > 0) return { ...card, visits };
  return matches(spotText(card.truck, card.name), words) ? card : null;
}

/**
 * The trucks a search finds beyond the day's own cards. One that matches by itself comes with its
 * next day out; one that matches only by where it will be, with that stop.
 */
export function otherMatches({
  data,
  shown,
  words,
  cuisine,
  nextOut,
  now,
}: {
  data: FoodTrucksData;
  /** Keys of the cards already on the page */
  shown: Set<string>;
  words: string[];
  cuisine: TruckCategory | null;
  nextOut: Map<string, NextOut>;
  now: EasternNow;
}): TruckRow[] {
  const upcoming = data.stops.filter((stop) => stop.date >= now.date && !isOver(stop, now));
  const row = (name: string, truck: FoodTruck | null, { date, place }: TruckStop) => ({
    name,
    truck,
    out: { date, place: place.name },
  });

  const known = data.trucks.flatMap((truck): TruckRow[] => {
    const { name } = truck;
    if (shown.has(cardName(name)) || (cuisine && truck.category !== cuisine)) return [];
    const own = truckText(truck, name);
    if (matches(own, words)) return [{ name, truck, out: nextOut.get(truck.key) }];
    const stop = upcoming.find(
      (s) => s.truckKey === truck.key && matches([...own, ...placeText(s.place)], words)
    );
    if (stop) return [row(name, truck, stop)];
    return matches(spotText(truck, name), words)
      ? [{ name, truck, out: nextOut.get(truck.key) }]
      : [];
  });

  // Trucks that aren't in the directory, by their first stop that matches
  const others = new Map<string, TruckRow>();
  if (!cuisine || cuisine === 'Everything else') {
    for (const stop of upcoming) {
      const name = stop.truckName;
      if (stop.truckKey || shown.has(cardName(name)) || others.has(name)) continue;
      if (matches([name, ...placeText(stop.place)], words)) others.set(name, row(name, null, stop));
    }
  }
  return [...known, ...others.values()];
}
