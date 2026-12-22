import { MapPin } from 'lucide-react';
import type { FoodTruck, FoodTrucksData, TruckStop } from '@/lib/food-trucks/types';
import { currentHours, reopensOn } from '@/lib/food-trucks/hours';
import { directionsUrl, formatDay, formatHours, stopId, weekHours } from './format';
import type { RareTrucks } from './rare';
import { RareTag } from './TruckLine';
import TruckLinks from './TruckLinks';

/** Stops on a card before "N more stops" */
const STOPS_SHOWN = 2;

interface TruckDirectoryProps {
  data: FoodTrucksData;
  today: string;
  /** The trucks to show, in any order */
  trucks: FoodTruck[];
  rare: RareTrucks;
  /** Opens that stop's truck on its day */
  onPickStop: (stop: TruckStop) => void;
}

/** Trucks A to Z, each with its next stops and usual spot. Ones with nowhere to be go last. */
export default function TruckDirectory({
  data,
  today,
  trucks,
  rare,
  onPickStop,
}: TruckDirectoryProps) {
  const stopsByTruck = new Map<string, TruckStop[]>();
  for (const stop of data.stops) {
    if (!stop.truckKey || stop.date < today) continue;
    const list = stopsByTruck.get(stop.truckKey);
    if (list) list.push(stop);
    else stopsByTruck.set(stop.truckKey, [stop]);
  }
  const entries = [...trucks]
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .map((truck) => ({ truck, stops: stopsByTruck.get(truck.key) ?? [] }));
  const placed = entries.filter((entry) => entry.stops.length > 0 || entry.truck.usualSpot);
  const unplaced = entries.filter((entry) => entry.stops.length === 0 && !entry.truck.usualSpot);

  const grid = (list: typeof entries) => (
    <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {list.map(({ truck, stops }) => (
        <TruckCard
          key={truck.key}
          truck={truck}
          stops={stops}
          today={today}
          rare={rare.has(truck.key)}
          onPickStop={onPickStop}
        />
      ))}
    </ul>
  );

  return (
    <>
      {placed.length > 0 && grid(placed)}
      {unplaced.length > 0 && (
        <>
          <h3 className="mt-8 text-lg font-semibold text-gray-900 dark:text-gray-100">
            No stops posted right now
          </h3>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Check the truck&apos;s own page to see where it&apos;ll be next.
          </p>
          {grid(unplaced)}
        </>
      )}
    </>
  );
}

function TruckCard({
  truck,
  stops,
  today,
  rare,
  onPickStop,
}: {
  truck: FoodTruck;
  stops: TruckStop[];
  today: string;
  rare: boolean;
  onPickStop: (stop: TruckStop) => void;
}) {
  const spot = truck.usualSpot;
  const hours = spot ? currentHours(spot, today) : [];
  const reopens = spot && reopensOn(spot, today);
  const extra = stops.length - STOPS_SHOWN;
  const stopItem = (stop: TruckStop) => {
    const hours = formatHours(stop.start, stop.end);
    return (
      <li key={stopId(stop)}>
        <button
          type="button"
          onClick={() => onPickStop(stop)}
          className="cursor-pointer text-left truck-link"
        >
          {formatDay(stop.date)}
        </button>
        <span className="block text-gray-700 dark:text-gray-300">
          {stop.place.name}
          {hours && ` · ${hours}`}
        </span>
      </li>
    );
  };

  return (
    <li className="flex min-w-0 flex-col rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold text-gray-900 dark:text-gray-100">{truck.name}</h3>
        {rare && <RareTag />}
      </div>
      <p className="text-sm text-gray-600 dark:text-gray-400">{truck.serves ?? truck.category}</p>
      {rare && <p className="text-sm text-gray-700 dark:text-gray-300">{truck.rare}</p>}
      {truck.note && <p className="mt-1 text-sm text-gray-700 dark:text-gray-300">{truck.note}</p>}

      {stops.length > 0 && (
        <ul className="mt-3 space-y-2 text-sm">{stops.slice(0, STOPS_SHOWN).map(stopItem)}</ul>
      )}
      {extra > 0 && (
        <details className="mt-2 text-sm">
          <summary className="w-fit cursor-pointer rounded text-gray-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-gray-300">
            {extra} more {extra === 1 ? 'stop' : 'stops'}
          </summary>
          <ul className="mt-2 space-y-2">{stops.slice(STOPS_SHOWN).map(stopItem)}</ul>
        </details>
      )}

      {spot && (
        <div className="mt-3 text-sm text-gray-700 dark:text-gray-300">
          <a
            href={directionsUrl(spot)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-start gap-1 rounded underline decoration-gray-400/50 underline-offset-2 hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <MapPin size={14} aria-hidden="true" className="mt-[3px] shrink-0" />
            <span>
              Usually at {spot.name}
              {spot.town && !spot.name.includes(spot.town) && `, ${spot.town}`}
              <span className="sr-only"> (directions)</span>
            </span>
          </a>
          <div className="pl-[18px] text-gray-600 dark:text-gray-400">
            {reopens && (
              <p className="font-medium text-amber-800 dark:text-amber-300">
                Closed until {formatDay(reopens)}
              </p>
            )}
            {weekHours(hours).map((line) => (
              <p key={line}>{line}</p>
            ))}
            {hours.length === 0 && (
              <a
                href={spot.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="truck-link"
              >
                Hours not listed, so check first
              </a>
            )}
          </div>
        </div>
      )}

      <div className="mt-auto pt-2">
        <TruckLinks truck={truck} />
      </div>
    </li>
  );
}
