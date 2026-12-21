import { isHoliday, spotHoursOn } from '@/lib/food-trucks/hours';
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
  /** In the data's order: earliest first, unknown times last */
  places: PlaceStops[];
  /** Trucks open where they always park, earliest first */
  spots: SpotTruck[];
  /** Trucks with a stop */
  stopCount: number;
  /** Trucks in all. On a holiday only those with a stop: the usual hours may not hold. */
  truckCount: number;
}

/** Could the truck be at this stop during its usual hours? Yes, unless the times rule it out. */
function clashes(stop: TruckStop, { open, close }: OpenHours): boolean {
  if (!stop.start || !stop.end || close <= open || stop.end <= stop.start) return true;
  return stop.start < close && open < stop.end;
}

export function planDay({ trucks, stops }: FoodTrucksData, date: string): DayPlan {
  const places = new Map<string, PlaceStops>();
  const stopsOfTruck = new Map<string, TruckStop[]>();
  for (const stop of stops) {
    if (stop.date !== date) continue;
    const key = stop.place.key ?? `${stop.place.name}|${stop.place.address ?? ''}`;
    const group = places.get(key);
    if (group) group.stops.push(stop);
    else places.set(key, { key, place: stop.place, stops: [stop] });

    const truck = stop.truckKey ?? stop.truckName;
    stopsOfTruck.set(truck, [...(stopsOfTruck.get(truck) ?? []), stop]);
  }

  // A truck with a stop that day isn't at its usual spot at the same time
  const spots = trucks
    .flatMap((truck) => {
      if (!truck.usualSpot) return [];
      const out = stopsOfTruck.get(truck.key) ?? [];
      const periods = spotHoursOn(truck.usualSpot, date).filter(
        (period) => !out.some((stop) => clashes(stop, period))
      );
      return periods.length > 0 ? [{ truck, spot: truck.usualSpot, periods }] : [];
    })
    .sort(
      (a, b) =>
        a.periods[0].open.localeCompare(b.periods[0].open) ||
        a.truck.name.localeCompare(b.truck.name, 'en')
    );

  const alsoAtSpot = spots.filter(({ truck }) => stopsOfTruck.has(truck.key)).length;
  return {
    places: [...places.values()],
    spots,
    stopCount: stopsOfTruck.size,
    truckCount: stopsOfTruck.size + (isHoliday(date) ? 0 : spots.length - alsoAtSpot),
  };
}

export function periodsText(periods: OpenHours[]): string {
  return periods.map(({ open, close }) => formatHours(open, close)).join(' and ');
}

/** The day's pins: trucks within about 10 meters of each other share one */
export function mapPoints({ places, spots }: DayPlan): MapPoint[] {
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
      });
    }
  }
  for (const { truck, spot, periods } of spots) {
    add(spot, false, { name: truck.name, hours: periodsText(periods) });
  }
  return [...points.values()];
}
