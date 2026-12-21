'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { MapPin, Search, X } from 'lucide-react';
import {
  TRUCK_CATEGORIES,
  type FoodTruck,
  type FoodTrucksData,
  type TruckCategory,
  type TruckStop,
} from '@/lib/food-trucks/types';
import { currentHours, reopensOn } from '@/lib/food-trucks/hours';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { directionsUrl, formatDay, formatHours, setUrlParams, stopId, weekHours } from './format';
import type { RareTrucks } from './rare';
import { RARE_LABEL, RareTag } from './TruckLine';
import TruckLinks from './TruckLinks';

/** Stops on a card before "N more stops" */
const STOPS_SHOWN = 2;

/** The chip beside the cuisines */
const RARE = RARE_LABEL;
type Chip = TruckCategory | typeof RARE;
const CHIPS: Chip[] = [RARE, ...TRUCK_CATEGORIES];

/** 'Mexican & Latin' -> 'mexican-latin', for ?cuisine= */
const slugOf = (category: Chip) => category.toLowerCase().replace(/[^a-z]+/g, '-');

/** Lowercase, without accents or apostrophes, so "joses" finds "José's" */
const searchable = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\p{M}'’]/gu, '')
    .toLowerCase();

/** Every word has to appear somewhere; "tacos" also finds "taco" */
const matches = (text: string, words: string[]) =>
  words.every(
    (word) =>
      text.includes(word) ||
      (word.length >= 4 && word.endsWith('s') && text.includes(word.slice(0, -1)))
  );

function chipClasses(active: boolean): string {
  return `inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors sm:py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-50 dark:focus-visible:ring-offset-gray-950 ${
    active
      ? 'border-brand-600 bg-brand-600 text-white'
      : 'border-gray-200 bg-white text-gray-700 hover:border-brand-400 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-300 dark:hover:border-brand-500'
  }`;
}

interface TruckDirectoryProps {
  data: FoodTrucksData;
  today: string;
  rare: RareTrucks;
  /** Shows that stop in its day's list */
  onPickStop: (stop: TruckStop) => void;
}

/** Every truck, with search and cuisine chips. Both live in the URL (?q=, ?cuisine=). */
export default function TruckDirectory({ data, today, rare, onPickStop }: TruckDirectoryProps) {
  const searchParams = useSearchParams();
  const [query, setQuery] = useState(() => searchParams.get('q') ?? '');
  const [cuisine, setCuisine] = useState<Chip | null>(
    () => CHIPS.find((c) => slugOf(c) === searchParams.get('cuisine')) ?? null
  );
  const settledQuery = useDebounce(query, 300);
  const searchId = useId();
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setUrlParams({ q: settledQuery.trim() || null, cuisine: cuisine && slugOf(cuisine) });
  }, [settledQuery, cuisine]);

  const entries = useMemo(() => {
    const stopsByTruck = new Map<string, TruckStop[]>();
    for (const stop of data.stops) {
      if (!stop.truckKey || stop.date < today) continue;
      const list = stopsByTruck.get(stop.truckKey);
      if (list) list.push(stop);
      else stopsByTruck.set(stop.truckKey, [stop]);
    }
    return [...data.trucks]
      .sort((a, b) => a.name.localeCompare(b.name, 'en'))
      .map((truck) => {
        const stops = stopsByTruck.get(truck.key) ?? [];
        const text = searchable(
          [
            truck.name,
            ...truck.aliases,
            truck.category,
            truck.serves,
            truck.usualSpot?.name,
            truck.usualSpot?.town,
            ...stops.flatMap(({ place }) => [place.name, place.town ?? place.address]),
          ].join(' ')
        );
        return { truck, stops, text };
      });
  }, [data, today]);

  // Search first, so each chip says how many it would show for this search
  const words = searchable(query).split(/\s+/).filter(Boolean);
  const searched = entries.filter((entry) => matches(entry.text, words));
  const inChip = ({ truck }: (typeof entries)[number], chip: Chip) =>
    chip === RARE ? rare.has(truck.key) : truck.category === chip;
  const shown = searched.filter((entry) => !cuisine || inChip(entry, cuisine));
  const placed = shown.filter((entry) => entry.stops.length > 0 || entry.truck.usualSpot);
  const unplaced = shown.filter((entry) => entry.stops.length === 0 && !entry.truck.usualSpot);

  // The clear buttons go away once pressed, so focus returns to the search box
  function clearFilters() {
    setQuery('');
    setCuisine(null);
    searchRef.current?.focus();
  }

  const grid = (list: typeof shown) => (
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
    <section aria-labelledby="every-truck" className="mt-10">
      <h2
        id="every-truck"
        className="scroll-mt-4 font-display text-2xl font-semibold text-gray-900 sm:text-3xl dark:text-gray-100"
      >
        Every truck
      </h2>
      <div className="relative mt-3 max-w-xl">
        <label htmlFor={searchId} className="sr-only">
          Search food trucks
        </label>
        <Search
          size={18}
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400"
        />
        <input
          ref={searchRef}
          id={searchId}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search trucks, food, places"
          autoComplete="off"
          className="w-full rounded-xl border border-gray-200 bg-white py-2.5 pl-10 pr-11 text-sm text-gray-900 placeholder:text-gray-500 focus:outline-none focus-visible:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-500/40 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-100 dark:placeholder:text-gray-400 [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              searchRef.current?.focus();
            }}
            aria-label="Clear search"
            className="absolute right-1.5 top-1/2 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Phones: one row that scrolls sideways to the screen's edge. sm and up: the chips wrap. */}
      <div
        role="group"
        aria-label="Filter the trucks"
        className="-mx-3 mt-3 flex gap-2 overflow-x-auto px-3 py-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden"
      >
        <button
          type="button"
          aria-pressed={!cuisine}
          onClick={() => setCuisine(null)}
          className={chipClasses(!cuisine)}
        >
          All <span className="font-normal">{searched.length}</span>
        </button>
        {CHIPS.map((chip) => {
          const count = searched.filter((entry) => inChip(entry, chip)).length;
          const active = cuisine === chip;
          if (count === 0 && !active) return null;
          return (
            <button
              key={chip}
              type="button"
              aria-pressed={active}
              onClick={() => setCuisine(active ? null : chip)}
              className={chipClasses(active)}
            >
              {chip} <span className="font-normal">{count}</span>
            </button>
          );
        })}
      </div>

      <p aria-live="polite" className="sr-only">
        {words.length > 0 || cuisine
          ? `${shown.length} truck${shown.length === 1 ? '' : 's'} shown`
          : ''}
      </p>

      {shown.length === 0 && (
        <div className="mt-3 rounded-xl border border-gray-200 bg-white p-8 text-center dark:border-gray-800 dark:bg-gray-900">
          <p className="text-gray-700 dark:text-gray-300">No trucks match that.</p>
          <button
            type="button"
            onClick={clearFilters}
            className="mt-2 min-h-9 cursor-pointer text-sm truck-link"
          >
            Show every truck
          </button>
        </div>
      )}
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
    </section>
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
