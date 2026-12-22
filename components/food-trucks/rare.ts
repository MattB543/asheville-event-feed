import { addDays, isOver, isStopOpenNow, type EasternNow } from '@/lib/food-trucks/hours';
import type { FoodTruck, FoodTrucksData, TruckStop } from '@/lib/food-trucks/types';

/** The trucks that are rare right now, each with its stops in the Asheville area */
export type RareTrucks = Map<string, TruckStop[]>;

/** Within 15 miles of Pack Square. A degree here is 69 miles north to south and 56 east to west. */
function inAsheville({ lat, lng }: TruckStop['place']): boolean {
  if (lat === null || lng === null) return false;
  return Math.hypot((lat - 35.5951) * 69, (lng + 82.5515) * 56.2) <= 15;
}

/** The rare label's tooltip: the truck's own reason, then what rare means here */
export const rareTip = (truck: FoodTruck | null) =>
  `${truck?.rare ? `${truck.rare}. ` : ''}In the Asheville area 3 days or fewer in the next month.`;

/** What counts as rare: marked so in the directory, and in the area on 3 of the next 30 days at most */
export function rareTrucks({ trucks, stops }: FoodTrucksData, today: string): RareTrucks {
  const rare: RareTrucks = new Map();
  for (const truck of trucks) {
    if (!truck.rare) continue;
    const visits = stops.filter((stop) => stop.truckKey === truck.key && inAsheville(stop.place));
    const days = new Set(visits.map((stop) => stop.date));
    const soon = [...days].filter((date) => date >= today && date < addDays(today, 30));
    if (soon.length <= 3) rare.set(truck.key, visits);
  }
  return rare;
}

/** Is this stop a rare truck's visit to the Asheville area? At home in Dillsboro it's nothing special. */
export const isRareVisit = (rare: RareTrucks, stop: TruckStop) =>
  !!rare.get(stop.truckKey ?? '')?.includes(stop);

export interface RareVisit {
  truck: FoodTruck;
  stop: TruckStop;
  /** The next day it's back after that */
  also: string | null;
}

/** Each rare truck's next visit, soonest first */
export function nextVisits(trucks: FoodTruck[], rare: RareTrucks, now: EasternNow): RareVisit[] {
  return trucks
    .flatMap((truck) => {
      const [stop, ...rest] = (rare.get(truck.key) ?? []).filter(
        (visit) => isStopOpenNow(visit, now) || (visit.date >= now.date && !isOver(visit, now))
      );
      const also = rest.find((visit) => visit.date > stop.date)?.date ?? null;
      return stop ? [{ truck, stop, also }] : [];
    })
    .sort(
      (a, b) =>
        a.stop.date.localeCompare(b.stop.date) ||
        (a.stop.start ?? '99').localeCompare(b.stop.start ?? '99')
    );
}
