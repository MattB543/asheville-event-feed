'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { ChevronDown, Map as MapIcon, MapPin } from 'lucide-react';
import { addDays, easternNow, isStopOpenNow, type EasternNow } from '@/lib/food-trucks/hours';
import type { FoodTruck, FoodTrucksData } from '@/lib/food-trucks/types';
import { isOver, mapPoints, periodsText, planDay, spotStatus, type PlaceStops } from './dayPlan';
import {
  addressLine,
  dayParts,
  directionsUrl,
  formatDay,
  formatHours,
  setUrlParams,
} from './format';
import TruckDirectory from './TruckDirectory';
import type { MapPoint } from './TruckMap';
import TruckLinks from './TruckLinks';
import './food-trucks.css';

const TruckMap = dynamic(() => import('./TruckMap'), {
  ssr: false,
  loading: () => (
    <p className="flex h-full items-center justify-center text-sm text-gray-600 dark:text-gray-400">
      Loading the map
    </p>
  ),
});

/** Days with a button of their own: two weeks, two rows of seven on a wide screen */
const STRIP_DAYS = 14;
/** Usual spots shown before "See all N" */
const SPOTS_SHOWN = 6;

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-gray-900';
const OUTLINE_BUTTON = `min-h-10 cursor-pointer items-center justify-center gap-2 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-800 hover:border-brand-400 dark:border-gray-700 dark:text-gray-200 dark:hover:border-brand-500 ${FOCUS_RING}`;

const plural = (count: number) => `${count} truck${count === 1 ? '' : 's'}`;

/** The Eastern wall clock. Starts from the server's, so the HTML and the first render agree. */
function useEasternNow(initial: EasternNow): EasternNow {
  const [now, setNow] = useState(initial);
  useEffect(() => {
    const tick = () =>
      setNow((old) => {
        const next = easternNow();
        return next.date === old.date && next.time === old.time ? old : next;
      });
    tick();
    const timer = setInterval(tick, 20_000);
    // A phone pauses the timer of a tab in the background
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  return now;
}

interface FoodTruckFinderProps {
  data: FoodTrucksData;
  initialNow: EasternNow;
}

/** The whole page under its heading: pick a day, see who's out and where, then every truck. */
export default function FoodTruckFinder({ data, initialNow }: FoodTruckFinderProps) {
  const now = useEasternNow(initialNow);
  const searchParams = useSearchParams();
  // Read from the URL (?day=) once, after that the URL follows
  const [picked, setPicked] = useState(() => searchParams.get('day'));
  const [allSpots, setAllSpots] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);

  const today = now.date;
  // The strip's two weeks, then any later day somebody has a stop
  const { strip, later } = useMemo(() => {
    const days = Array.from({ length: STRIP_DAYS }, (_, index) => addDays(today, index));
    const beyond = new Set(
      data.stops.map((stop) => stop.date).filter((date) => date > days[days.length - 1])
    );
    const plans = (dates: string[]) => dates.map((date) => planDay(data, date, now));
    return { strip: plans(days), later: plans([...beyond].sort()) };
  }, [data, today, now]);
  const days = [...strip, ...later];

  // A day that has passed, or that nothing is listed for, falls back to today
  const plan = days.find((option) => option.date === picked) ?? strip[0];
  const { date, holiday } = plan;
  const nextDay = days.find((option) => option.date > date && option.stopCount > 0);
  const trucksByKey = useMemo(
    () => new Map(data.trucks.map((truck) => [truck.key, truck])),
    [data.trucks]
  );
  const points = mapPoints(plan, trucksByKey);

  // Today, what's finished goes last and the usual spots that are open come first
  const finished = (group: PlaceStops) => Number(group.stops.every((stop) => isOver(stop, now)));
  const places = [...plan.places].sort((a, b) => finished(a) - finished(b));
  const order = ['open', null, 'over'];
  const spots = plan.spots
    .map((entry) => ({ ...entry, status: spotStatus(entry, plan, now) }))
    .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  const openCount =
    spots.filter(({ status }) => status === 'open').length +
    places.flatMap(({ stops }) => stops).filter((stop) => isStopOpenNow(stop, now)).length;

  function pickDay(day: string) {
    setPicked(day);
    setAllSpots(false);
  }

  // Also takes a day that has passed out of an old link
  useEffect(() => {
    setUrlParams({ day: date === today ? null : date });
  }, [date, today]);

  // From the directory below, the day has to be brought back into view
  function goToDay(day: string) {
    pickDay(day);
    headingRef.current?.focus({ preventScroll: true });
    headingRef.current?.scrollIntoView({ block: 'start' });
  }

  // A day from a shared link can sit off the side of a phone's strip. Scrolls the strip only.
  useEffect(() => {
    const row = stripRef.current;
    const button = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !button) return;
    const rowBox = row.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    if (box.left < rowBox.left || box.right > rowBox.right) {
      row.scrollLeft += box.left - rowBox.left - 12;
    }
  }, [date]);

  return (
    <>
      <div className="mt-5">
        <div aria-hidden="true" className="truck-awning relative -mx-1 rounded-t-md" />
        <div className="-mt-3 rounded-b-xl border border-gray-200 bg-white pt-6 dark:border-gray-800 dark:bg-gray-900">
          <div
            ref={stripRef}
            role="group"
            aria-label="Pick a day"
            className="flex gap-1.5 overflow-x-auto px-3 py-1 [scrollbar-width:none] sm:px-5 md:grid md:grid-cols-7 md:overflow-visible [&::-webkit-scrollbar]:hidden"
          >
            {strip.map((option, index) => (
              <DayButton
                key={option.date}
                date={option.date}
                name={index === 0 ? 'Today' : index === 1 ? 'Tomorrow' : null}
                count={option.truckCount}
                active={option.date === date}
                onPick={() => pickDay(option.date)}
              />
            ))}
          </div>
          {later.length > 0 && (
            <label className="relative mx-3 mt-2 flex max-w-xs items-center text-gray-800 sm:mx-5 dark:text-gray-200">
              <span className="sr-only">Later days</span>
              <select
                value={date > strip[strip.length - 1].date ? date : ''}
                onChange={(event) => pickDay(event.target.value)}
                className={`min-h-10 w-full cursor-pointer appearance-none rounded-lg border border-gray-200 bg-white pl-3 pr-9 text-sm hover:border-brand-400 dark:border-gray-700 dark:bg-gray-900 ${FOCUS_RING}`}
              >
                <option value="" disabled>
                  Later days
                </option>
                {later.map((option) => (
                  <option key={option.date} value={option.date}>
                    {formatDay(option.date)} ({plural(option.truckCount)})
                  </option>
                ))}
              </select>
              <ChevronDown
                size={16}
                aria-hidden="true"
                className="pointer-events-none absolute right-3"
              />
            </label>
          )}

          <div className="mt-4 border-t border-dashed border-gray-300 px-3 pt-5 pb-5 sm:px-5 dark:border-gray-700">
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="scroll-mt-4 font-display text-xl font-semibold text-gray-900 outline-none sm:text-3xl dark:text-gray-100"
            >
              {formatDay(date)}
            </h2>
            <p aria-live="polite" className="mt-1 text-sm text-gray-600 dark:text-gray-400">
              {plan.stopCount > 0 &&
                `${plural(plan.stopCount)} making ${plan.stopCount === 1 ? 'a stop' : 'stops'}`}
              {plan.stopCount > 0 && spots.length > 0 && !holiday && ', '}
              {spots.length > 0 &&
                !holiday &&
                `${plan.stopCount > 0 ? spots.length : plural(spots.length)} at their usual spot`}
              {openCount > 0 && (
                <span className="font-medium text-emerald-700 dark:text-emerald-400">
                  {' '}
                  · {openCount} open now
                </span>
              )}
            </p>

            <div className="mt-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-8">
              {points.length > 0 && <DayMap points={points} />}
              <div
                id="stops"
                tabIndex={-1}
                className="min-w-0 outline-none lg:col-start-1 lg:row-start-1"
              >
                {places.length > 0 ? (
                  <ul className="divide-y divide-dashed divide-gray-300 dark:divide-gray-700">
                    {places.map((group) => (
                      <PlaceEntry
                        key={group.key}
                        group={group}
                        now={now}
                        trucksByKey={trucksByKey}
                      />
                    ))}
                  </ul>
                ) : (
                  <div className="rounded-lg bg-gray-50 p-5 text-sm text-gray-700 dark:bg-gray-800/60 dark:text-gray-300">
                    <p>
                      {spots.length > 0 && !holiday
                        ? `No stops listed for ${formatDay(date)}, but the trucks below should be at their usual spot.`
                        : `Nothing listed for ${formatDay(date)}. Many trucks only post a few days ahead.`}
                    </p>
                    {nextDay && (
                      <button
                        type="button"
                        onClick={() => goToDay(nextDay.date)}
                        className="mt-2 min-h-9 cursor-pointer text-left truck-link"
                      >
                        See {formatDay(nextDay.date)} ({plural(nextDay.truckCount)})
                      </button>
                    )}
                  </div>
                )}
                {spots.length > 0 && (
                  <section aria-labelledby="usual-spots" className="mt-8">
                    <h3
                      id="usual-spots"
                      className="font-display text-xl font-semibold text-gray-900 dark:text-gray-100"
                    >
                      At their usual spot
                    </h3>
                    {holiday ? (
                      <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
                        These are normal hours. Many trucks close for the holiday, so check first.
                      </p>
                    ) : (
                      <p className="text-sm text-gray-600 dark:text-gray-400">
                        These trucks stay put and keep regular hours.
                      </p>
                    )}
                    <ul className="mt-3 grid gap-x-8 sm:grid-cols-2 lg:grid-cols-1">
                      {(allSpots ? spots : spots.slice(0, SPOTS_SHOWN)).map((entry) => (
                        <li
                          key={entry.truck.key}
                          className="min-w-0 border-t border-dashed border-gray-300 py-3 dark:border-gray-700"
                        >
                          <TruckLine
                            name={entry.truck.name}
                            truck={entry.truck}
                            hours={periodsText(entry.periods)}
                            open={entry.status === 'open'}
                            over={entry.status === 'over'}
                          >
                            <DirectionsLink place={entry.spot} name={entry.spot.name} />
                          </TruckLine>
                        </li>
                      ))}
                    </ul>
                    {spots.length > SPOTS_SHOWN && (
                      <button
                        type="button"
                        onClick={() => setAllSpots(!allSpots)}
                        className={`mt-2 inline-flex w-full sm:w-auto ${OUTLINE_BUTTON}`}
                      >
                        {allSpots ? 'Show fewer' : `See all ${spots.length} at their usual spot`}
                      </button>
                    )}
                  </section>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      <TruckDirectory data={data} today={today} onPickDay={goToDay} />
    </>
  );
}

function DayButton({
  date,
  name,
  count,
  active,
  onPick,
}: {
  date: string;
  /** "Today" or "Tomorrow", in place of the weekday */
  name: string | null;
  count: number;
  active: boolean;
  onPick: () => void;
}) {
  const { weekday, monthDay } = dayParts(date);
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onPick}
      className={`min-w-[6.5rem] shrink-0 cursor-pointer rounded-lg border px-2 py-2 text-center whitespace-nowrap transition-colors md:min-w-0 ${FOCUS_RING} ${
        active
          ? 'border-brand-600 bg-brand-600 text-white'
          : 'border-gray-200 text-gray-800 hover:border-brand-400 dark:border-gray-700 dark:text-gray-200 dark:hover:border-brand-500'
      }`}
    >
      <span className="block text-sm font-semibold">{name ?? weekday}</span>
      <span className="block text-xs">{monthDay}</span>
      <span
        className={`mt-1 block text-xs ${active ? 'text-white' : 'text-gray-600 dark:text-gray-400'}`}
      >
        {count > 0 ? plural(count) : 'None yet'}
      </span>
    </button>
  );
}

/**
 * Beside the list from lg, behind a button below it. The map's code loads once its box shows, and the
 * map goes when the box is hidden: Leaflet can't measure a hidden one.
 */
function DayMap({ points }: { points: MapPoint[] }) {
  const [shown, setShown] = useState(false);
  const [needed, setNeeded] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setNeeded(entry.contentRect.height > 0));
    observer.observe(boxRef.current!);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="mb-5 lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1 lg:mb-0">
      <button
        type="button"
        aria-expanded={shown}
        onClick={() => setShown(!shown)}
        className={`inline-flex lg:hidden ${OUTLINE_BUTTON}`}
      >
        <MapIcon size={16} aria-hidden="true" />
        {shown ? 'Hide map' : 'Show map'}
      </button>
      <div ref={boxRef} className={`mt-3 lg:mt-0 lg:block ${shown ? '' : 'hidden'}`}>
        {/* Every pin is a tab stop, and the list has the same trucks */}
        <a
          href="#stops"
          className="sr-only focus:not-sr-only focus:mb-2 focus:inline-block truck-link"
        >
          Skip the map
        </a>
        <div className="truck-map isolate h-80 overflow-hidden rounded-lg border border-gray-200 bg-gray-100 sm:h-96 lg:h-[min(70vh,32rem)] dark:border-gray-700 dark:bg-gray-800">
          {needed && <TruckMap points={points} />}
        </div>
        <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-400">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="size-3 rounded-full bg-[#b4532f]" />
            Stop that day
          </span>
          {points.some((point) => !point.hasStop) && (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="size-2.5 rounded-full bg-brand-600" />
              Usual spot
            </span>
          )}
          <span>Zoom out for places outside Asheville</span>
          <span className="hidden pointer-coarse:inline">Use two fingers to move the map</span>
        </p>
      </div>
    </div>
  );
}

/** Where a place is, opening Google Maps directions; `name` when that isn't above already */
function DirectionsLink({
  place,
  name,
}: {
  place: Parameters<typeof directionsUrl>[0];
  name?: string;
}) {
  const address = addressLine(place);
  // Some usual spots are named by their street address
  const label = name && address?.startsWith(name) ? undefined : name;
  return (
    <a
      href={directionsUrl(place)}
      target="_blank"
      rel="noopener noreferrer"
      className="group/place inline-flex max-w-full items-start gap-1 rounded py-1 text-sm text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-gray-400"
    >
      <MapPin size={14} aria-hidden="true" className="mt-[3px] shrink-0" />
      <span className="min-w-0 underline decoration-gray-400/50 underline-offset-2 group-hover/place:decoration-current">
        <span className="sr-only">Directions to </span>
        {[label, address].filter(Boolean).join(', ') || 'Directions'}
      </span>
    </a>
  );
}

function PlaceEntry({
  group: { place, stops },
  now,
  trucksByKey,
}: {
  group: PlaceStops;
  now: EasternNow;
  trucksByKey: Map<string, FoodTruck>;
}) {
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <h3 className="text-lg font-semibold leading-6 text-gray-900 dark:text-gray-100">
        {place.name}
      </h3>
      <DirectionsLink place={place} />
      <ul className="mt-1 space-y-3">
        {stops.map((stop) => {
          const truck = stop.truckKey ? trucksByKey.get(stop.truckKey) : undefined;
          return (
            <li key={`${stop.truckName} ${stop.date} ${stop.start}`}>
              <TruckLine
                name={stop.truckName}
                truck={truck}
                hours={formatHours(stop.start, stop.end)}
                open={isStopOpenNow(stop, now)}
                over={isOver(stop, now)}
              />
              <p className="text-xs text-gray-600 dark:text-gray-400">
                Listed by{' '}
                {stop.sources.map((source, index) => (
                  <span key={source.name}>
                    {index > 0 && (index === stop.sources.length - 1 ? ' and ' : ', ')}
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="truck-link"
                    >
                      {source.name}
                    </a>
                  </span>
                ))}
              </p>
            </li>
          );
        })}
      </ul>
    </li>
  );
}

/** A truck like a line on a menu board: its name, dots, its hours; then what it serves and its links */
function TruckLine({
  name,
  truck,
  hours,
  open,
  over = false,
  children,
}: {
  name: string;
  truck?: FoodTruck;
  hours: string | null;
  open: boolean;
  over?: boolean;
  children?: ReactNode;
}) {
  return (
    <>
      <p className="flex items-baseline gap-2">
        <span className="font-semibold text-gray-900 dark:text-gray-100">{name}</span>
        <span aria-hidden="true" className="truck-leader text-gray-400 dark:text-gray-600" />
        <span
          className={`shrink-0 text-right text-sm ${
            hours
              ? 'font-medium tabular-nums text-gray-900 dark:text-gray-100'
              : 'text-gray-600 dark:text-gray-400'
          }`}
        >
          {hours ?? 'Time not listed'}
        </span>
      </p>
      {(open || over || truck?.serves) && (
        <p className="text-sm text-gray-700 dark:text-gray-300">
          {open && (
            <span className="font-medium text-emerald-700 dark:text-emerald-400">
              <span
                aria-hidden="true"
                className="mr-1.5 inline-block size-2 rounded-full bg-current align-[1px]"
              />
              Open now
            </span>
          )}
          {over && <span className="font-medium">Done for today</span>}
          {(open || over) && truck?.serves && ' · '}
          {truck?.serves}
        </p>
      )}
      {truck?.note && <p className="text-sm text-gray-600 dark:text-gray-400">{truck.note}</p>}
      {children}
      {truck && <TruckLinks truck={truck} />}
    </>
  );
}
