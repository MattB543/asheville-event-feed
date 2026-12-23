import { isOver, type EasternNow } from '@/lib/food-trucks/hours';
import type { FoodTruck, FoodTrucksData, TruckCategory, TruckStop } from '@/lib/food-trucks/types';
import { cardName, type DayCard } from './dayCards';

/** Where a truck is next */
export interface NextOut {
  date: string;
  place: string;
}

/** A row in the list of trucks. Without `out`, nobody has posted where it's next. */
export interface TruckRow {
  truck: FoodTruck;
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
  truck?.usualSpot?.name,
  truck?.usualSpot?.town,
];
const placeText = ({ name, town, address }: TruckStop['place']) => [name, town ?? address];

/** Does the day's card match, by the truck or by where it is that day? */
export const cardMatches = (card: DayCard, words: string[]) =>
  matches(
    [...truckText(card.truck, card.name), ...card.visits.flatMap((v) => placeText(v.place))],
    words
  );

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
  return data.trucks.flatMap((truck): TruckRow[] => {
    if (shown.has(cardName(truck.name)) || (cuisine && truck.category !== cuisine)) return [];
    const own = truckText(truck, truck.name);
    if (matches(own, words)) return [{ truck, out: nextOut.get(truck.key) }];
    const stop = data.stops.find(
      (s) =>
        s.truckKey === truck.key &&
        s.date >= now.date &&
        !isOver(s, now) &&
        matches([...own, ...placeText(s.place)], words)
    );
    return stop ? [{ truck, out: { date: stop.date, place: stop.place.name } }] : [];
  });
}
