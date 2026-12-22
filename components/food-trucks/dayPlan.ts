import {
  addDays,
  isHoliday,
  isOpenNow,
  isStopOpenNow,
  spotHoursOn,
  type EasternNow,
} from '@/lib/food-trucks/hours';
import type {
  FoodTruck,
  FoodTrucksData,
  OpenHours,
  TruckStop,
  UsualSpot,
} from '@/lib/food-trucks/types';

export interface PlaceStops {
  key: string;
  place: TruckStop['place'];
  stops: TruckStop[];
}

export interface SpotTruck {
  truck: FoodTruck;
  spot: UsualSpot;
  periods: OpenHours[];
}

/** Everything out on one day */
export interface DayPlan {
  date: string;
  /** In the data's order: earliest first, unknown times last */
  places: PlaceStops[];
  /** Trucks open where they always park, earliest first */
  spots: SpotTruck[];
  /** Trucks with a stop */
  stopCount: number;
  /** Those plus the trucks at their usual spot, which a holiday leaves out */
  truckCount: number;
  /** The usual hours may not hold */
  holiday: boolean;
}

/** Could the truck be at this stop during its usual hours? Yes, unless the times rule it out. */
function clashes(stop: TruckStop, { open, close }: OpenHours): boolean {
  if (!stop.start || !stop.end || close <= open || stop.end <= stop.start) return true;
  return stop.start < close && open < stop.end;
}

/** Today's plan also has what began yesterday and is still open after midnight */
export function planDay({ trucks, stops }: FoodTrucksData, date: string, now: EasternNow): DayPlan {
  const isToday = date === now.date;
  const yesterday = addDays(date, -1);
  const places = new Map<string, PlaceStops>();
  const trucksWithStop = new Set<string>();
  for (const stop of stops) {
    if (stop.date !== date && !(isToday && isStopOpenNow(stop, now))) continue;
    const key = stop.place.key ?? `${stop.place.name}|${stop.place.address ?? ''}`;
    const group = places.get(key);
    if (group) group.stops.push(stop);
    else places.set(key, { key, place: stop.place, stops: [stop] });
    trucksWithStop.add(stop.truckKey ?? stop.truckName);
  }

  // A truck with a stop that day isn't at its usual spot at the same time
  const usualPeriods = (truck: FoodTruck, spot: UsualSpot, day: string) => {
    const out = stops.filter((stop) => stop.truckKey === truck.key && stop.date === day);
    return spotHoursOn(spot, day).filter((period) => !out.some((stop) => clashes(stop, period)));
  };
  const spots = trucks
    .flatMap((truck) => {
      const spot = truck.usualSpot;
      if (!spot) return [];
      const periods = usualPeriods(truck, spot, date);
      if (isToday && !isHoliday(yesterday)) {
        const late = usualPeriods(truck, spot, yesterday);
        periods.unshift(...late.filter((period) => isOpenNow([period], now)));
      }
      return periods.length > 0 ? [{ truck, spot, periods }] : [];
    })
    .sort(
      (a, b) =>
        a.periods[0].open.localeCompare(b.periods[0].open) ||
        a.truck.name.localeCompare(b.truck.name, 'en')
    );

  const holiday = isHoliday(date);
  const atSpots = holiday ? [] : spots.map(({ truck }) => truck.key);
  return {
    date,
    places: [...places.values()],
    spots,
    stopCount: trucksWithStop.size,
    truckCount: new Set([...trucksWithStop, ...atSpots]).size,
    holiday,
  };
}
