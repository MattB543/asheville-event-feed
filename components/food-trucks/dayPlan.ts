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
import { directionsUrl, formatHours } from './format';
import type { MapPoint } from './TruckMap';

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
  /** The usual hours may not hold */
  holiday: boolean;
  /** Trucks in all. On a holiday only those with a stop. */
  truckCount: number;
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

  const alsoAtSpot = spots.filter(({ truck }) => trucksWithStop.has(truck.key)).length;
  const holiday = isHoliday(date);
  return {
    date,
    places: [...places.values()],
    spots,
    stopCount: trucksWithStop.size,
    holiday,
    truckCount: trucksWithStop.size + (holiday ? 0 : spots.length - alsoAtSpot),
  };
}

/** A stop, or a usual spot's hours, that ended earlier today. One that runs past midnight hasn't. */
export function isOver(
  { date, start, end }: Pick<TruckStop, 'date' | 'start' | 'end'>,
  now: EasternNow
): boolean {
  return date === now.date && !!end && (!start || end > start) && now.time >= end;
}

/** "Open now" and "Done for today" at a usual spot. Neither on a holiday, when its hours may not hold. */
export function spotStatus(
  { periods }: SpotTruck,
  { date, holiday }: DayPlan,
  now: EasternNow
): 'open' | 'over' | null {
  if (holiday || date !== now.date) return null;
  if (isOpenNow(periods, now)) return 'open';
  return periods.every(({ open, close }) => isOver({ date, start: open, end: close }, now))
    ? 'over'
    : null;
}

export function periodsText(periods: OpenHours[]): string {
  // Last night's hours and tonight's can be the same
  return [...new Set(periods.map(({ open, close }) => formatHours(open, close)))].join(' and ');
}

/** The day's pins: trucks within about 10 meters of each other share one. No usual spots on a holiday. */
export function mapPoints(
  { places, spots, holiday }: DayPlan,
  trucksByKey: Map<string, FoodTruck>
): MapPoint[] {
  const points = new Map<string, MapPoint>();
  const add = (
    place: TruckStop['place'] | UsualSpot,
    hasStop: boolean,
    truck: MapPoint['trucks'][number]
  ) => {
    const { lat, lng, name } = place;
    if (lat === null || lng === null) return;
    const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const point = points.get(key);
    if (point) point.trucks.push(truck);
    else {
      points.set(key, {
        lat,
        lng,
        name,
        directionsUrl: directionsUrl(place),
        hasStop,
        trucks: [truck],
      });
    }
  };
  for (const { place, stops } of places) {
    for (const stop of stops) {
      add(place, true, {
        name: stop.truckName,
        hours: formatHours(stop.start, stop.end) ?? 'time not listed',
        serves: trucksByKey.get(stop.truckKey ?? '')?.serves ?? null,
      });
    }
  }
  for (const { truck, spot, periods } of holiday ? [] : spots) {
    add(spot, false, { name: truck.name, hours: periodsText(periods), serves: truck.serves });
  }
  return [...points.values()];
}
