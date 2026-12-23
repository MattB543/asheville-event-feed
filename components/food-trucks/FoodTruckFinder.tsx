'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { CalendarDays, ChevronDown, MapPin, Search, X } from 'lucide-react';
import {
  addDays,
  easternNow,
  holidayName,
  isRealDate,
  type EasternNow,
} from '@/lib/food-trucks/hours';
import Tooltip from '@/components/ui/Tooltip';
import {
  TRUCK_CATEGORIES,
  type FoodTruck,
  type TruckLogo,
  type FoodTrucksData,
  type TruckCategory,
} from '@/lib/food-trucks/types';
import { useDebounce } from '@/lib/hooks/useDebounce';
import {
  cardName,
  dayCards,
  formatMiles,
  isServing,
  leadVisit,
  milesBetween,
  rankVisits,
  truckCard,
  type DayCard,
  type Point,
} from './dayCards';
import { planDay } from './dayPlan';
import { CUISINES, truckPicture } from './food';
import { dayParts, formatDay, formatHours, otherTown, setUrlParams } from './format';
import { nextVisits, rareTip, rareTrucks } from './rare';
import { findCard, otherMatches, searchWords, type NextOut, type TruckRow } from './search';
import TruckDirectory from './TruckDirectory';
import TruckSheet, { pillClass } from './TruckSheet';
import './food-trucks.css';

/** Days with a button of their own. Later ones are picked from a calendar. */
const STRIP_DAYS = 7;
/** A tab away for longer than this gets the stops again when it's back */
const AWAY_MS = 30 * 60 * 1000;
/** A visitor this far from Asheville isn't here, so the list sorts from downtown */
const LOCAL_MILES = 60;

/** Where the list can sort from besides the visitor's own location */
const PLACES: { name: string; point: Point }[] = [
  { name: 'Downtown Asheville', point: [35.5951, -82.5515] },
  { name: 'West Asheville', point: [35.5785, -82.5932] },
  { name: 'North Asheville', point: [35.629, -82.556] },
  { name: 'Black Mountain', point: [35.6179, -82.3212] },
  { name: 'Weaverville', point: [35.6973, -82.5607] },
  { name: 'Arden', point: [35.4665, -82.5168] },
  { name: 'Hendersonville', point: [35.3185, -82.461] },
  { name: 'Waynesville', point: [35.4887, -82.9887] },
  { name: 'Brevard', point: [35.2334, -82.7343] },
];
type Origin = { name: string; point: Point; mine: boolean };
const DOWNTOWN: Origin = { ...PLACES[0], mine: false };

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-gray-950';

/** 'Mexican & Latin' -> 'mexican-latin', for ?cuisine= */
const slugOf = (category: string) => category.toLowerCase().replace(/[^a-z]+/g, '-');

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

/** Asks the server for the stops again after the date changes or a long time in the background */
function useFreshStops(today: string, loadedOn: string) {
  const router = useRouter();
  useEffect(() => {
    if (today !== loadedOn) router.refresh();
  }, [today, loadedOn, router]);
  useEffect(() => {
    let leftAt = Infinity;
    const onChange = () => {
      if (document.hidden) leftAt = Date.now();
      else if (Date.now() - leftAt > AWAY_MS) router.refresh();
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, [router]);
}

/** Where the list sorts from: downtown, until the visitor picks a place or asks for their own */
function useOrigin() {
  const [origin, setOrigin] = useState<Origin>(DOWNTOWN);
  /** Why the visitor's own location wasn't used */
  const [problem, setProblem] = useState<string | null>(null);
  // The browser can take a while to answer, and by then the visitor may have picked a place
  const asked = useRef(0);
  const pick = (next: Origin) => {
    asked.current++;
    setOrigin(next);
    setProblem(null);
  };
  const locate = () => {
    const ask = ++asked.current;
    const unshared = () =>
      ask === asked.current && setProblem("Your browser didn't share your location");
    if (!navigator.geolocation) return unshared();
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (ask !== asked.current) return;
        const point: Point = [coords.latitude, coords.longitude];
        if (milesBetween(point, DOWNTOWN.point) <= LOCAL_MILES) {
          pick({ name: 'you', point, mine: true });
        } else setProblem(`You're more than ${LOCAL_MILES} miles from Asheville`);
      },
      unshared,
      { timeout: 10_000, maximumAge: 10 * 60 * 1000 }
    );
  };
  return { origin, pick, locate, problem };
}

interface FoodTruckFinderProps {
  data: FoodTrucksData;
  initialNow: EasternNow;
}

/** The whole page under its heading: pick a day, see who's out, nearest first */
export default function FoodTruckFinder({ data, initialNow }: FoodTruckFinderProps) {
  const now = useEasternNow(initialNow);
  const searchParams = useSearchParams();
  const today = now.date;
  useFreshStops(today, initialNow.date);
  const { origin, pick: pickOrigin, locate, problem } = useOrigin();

  // Read from the URL once; after that the URL follows
  const [picked, setPicked] = useState(() => searchParams.get('day'));
  const [query, setQuery] = useState(() => searchParams.get('q') ?? '');
  const [cuisine, setCuisine] = useState<TruckCategory | null>(
    () => TRUCK_CATEGORIES.find((c) => slugOf(c) === searchParams.get('cuisine')) ?? null
  );
  const [openOnly, setOpenOnly] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [browse, setBrowse] = useState(false);
  /** The open popup: a card's key, its day, and the truck and search that led to it */
  const [sheet, setSheet] = useState<{
    key: string;
    date: string;
    truck?: FoodTruck | null;
    words?: string[];
  } | null>(null);
  const settledQuery = useDebounce(query, 300);
  const searchRef = useRef<HTMLInputElement>(null);

  const strip = useMemo(
    () => Array.from({ length: STRIP_DAYS }, (_, index) => addDays(today, index)),
    [today]
  );
  const lastDay = data.stops.reduce(
    (last, stop) => (stop.date > last ? stop.date : last),
    strip[strip.length - 1]
  );
  // It can come from the address bar, so it may not be a date. One that has passed is today.
  const date =
    picked && isRealDate(picked) && picked >= today && picked <= lastDay ? picked : today;
  const isToday = date === today;
  // The switch only shows on today, so it can't filter another day
  const openNow = isToday && openOnly;

  const trucksByKey = useMemo(
    () => new Map(data.trucks.map((truck) => [truck.key, truck])),
    [data.trucks]
  );
  const rare = useMemo(() => rareTrucks(data, today), [data, today]);
  const planFor = (day: string) => planDay(data, day, now);
  const plan = planFor(date);
  const cards = dayCards(plan, trucksByKey, rare);
  const counts = useMemo(
    () => new Map(strip.map((day) => [day, planDay(data, day, now).truckCount])),
    [data, strip, now]
  );

  useEffect(() => {
    setUrlParams({
      day: date === today ? null : date,
      q: settledQuery.trim() || null,
      cuisine: cuisine && slugOf(cuisine),
    });
  }, [date, today, settledQuery, cuisine]);

  const words = searchWords(query);
  const found = cards.flatMap((whole): Listed[] => {
    const card = !cuisine || whole.category === cuisine ? findCard(whole, words) : null;
    return card ? [{ card, lead: leadVisit(card, origin.point, now, plan.holiday) }] : [];
  });
  const byDistance = (a: Listed, b: Listed) =>
    (a.lead.miles ?? Infinity) - (b.lead.miles ?? Infinity) ||
    a.card.name.localeCompare(b.card.name, 'en');
  const live = found
    .filter(({ lead: { state } }) =>
      openNow ? isServing(state) : state !== 'done' && state !== 'unconfirmed'
    )
    .sort(byDistance);
  // On a holiday, trucks we know only the usual hours of. Listed on their own, and not counted.
  const unconfirmed = found.filter(({ lead }) => lead.state === 'unconfirmed').sort(byDistance);
  const done = openNow ? [] : found.filter(({ lead }) => lead.state === 'done').sort(byDistance);
  const openCount = found.filter(({ lead }) => isServing(lead.state)).length;
  const laterCount = found.filter(
    ({ lead }) => lead.state === 'later' || lead.state === 'unknown'
  ).length;

  const visits = nextVisits(data.trucks, rare, now);

  // Each truck's next day out, for the list of trucks. Past the last stop there are still weekly
  // hours to come, two weeks on when a holiday falls on the first.
  const nextOut = useMemo(() => {
    const twoWeeks = addDays(today, 14);
    const until = lastDay > twoWeeks ? lastDay : twoWeeks;
    const out = new Map<string, NextOut>();
    for (let day = today; day <= until; day = addDays(day, 1)) {
      const dayPlan = planDay(data, day, now);
      for (const card of dayCards(dayPlan, trucksByKey, rare)) {
        // By truck, since the two that share a card can be out on different days
        for (const { visit, state } of rankVisits(card, origin.point, now, dayPlan.holiday)) {
          if (!visit.truckKey || out.has(visit.truckKey)) continue;
          if (state === 'done' || state === 'unconfirmed') continue;
          out.set(visit.truckKey, { date: day, place: visit.place.name });
        }
      }
    }
    return out;
  }, [data, today, lastDay, now, trucksByKey, rare, origin.point]);

  // With a search or a cuisine, the trucks it finds on other days, or with nothing posted
  const elsewhere =
    words.length > 0 || cuisine
      ? otherMatches({
          data,
          // One that's done for today can still be out another day
          shown: new Set(
            found.filter(({ lead }) => lead.state !== 'done').map(({ card }) => card.key)
          ),
          words,
          cuisine,
          nextOut,
          now,
        })
      : [];

  function pickDay(day: string) {
    setPicked(day);
    setShowDone(false);
  }
  // The popup has its own date, so the page stays put behind it
  const openCard = ({ card, lead }: Listed) =>
    setSheet({ key: card.key, date, truck: trucksByKey.get(lead.visit.truckKey ?? ''), words });
  const openRow = ({ name, truck, out }: TruckRow, foundBy?: string[]) =>
    setSheet({ key: cardName(name), date: out?.date ?? today, truck, words: foundBy });
  function clearSearch() {
    setQuery('');
    setCuisine(null);
    searchRef.current?.focus();
  }

  const sheetDay =
    sheet &&
    dayCards(planFor(sheet.date), trucksByKey, rare).find(
      (card) =>
        card.key === sheet.key &&
        (!sheet.truck || card.visits.some((visit) => visit.truckKey === sheet.truck?.key))
    );
  const sheetCard = sheetDay
    ? {
        ...(findCard(sheetDay, sheet.words ?? []) ?? sheetDay),
        truck: sheet.truck ?? sheetDay.truck,
      }
    : sheet?.truck && truckCard(sheet.truck);
  const what = cuisine
    ? CUISINES[cuisine].label.toLowerCase()
    : words.length
      ? `“${query.trim()}”`
      : null;

  return (
    <>
      <div className="mt-4 flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-[1_1_20rem]">
          <Search
            size={18}
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400"
          />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Tacos, a truck, a brewery or a town"
            aria-label="Search food trucks"
            autoComplete="off"
            className="h-12 w-full rounded-xl border-2 border-gray-200 bg-white pl-11 pr-11 text-base text-gray-900 placeholder:text-gray-500 focus:border-brand-500 focus:outline-none dark:border-gray-800 dark:bg-gray-900 dark:text-gray-100 dark:placeholder:text-gray-400 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                searchRef.current?.focus();
              }}
              aria-label="Clear search"
              className={`absolute right-2 top-1/2 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 ${FOCUS_RING}`}
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        <label className="relative flex w-full min-w-0 items-center text-gray-900 sm:w-auto dark:text-gray-100">
          <MapPin
            size={16}
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 text-[#d4623c]"
          />
          <span className="sr-only">Sort by distance from</span>
          <select
            value={
              origin.mine ? 'me' : String(PLACES.findIndex((place) => place.name === origin.name))
            }
            onChange={(event) => {
              const { value } = event.target;
              if (value === 'locate') locate();
              else if (value !== 'me') pickOrigin({ ...PLACES[Number(value)], mine: false });
            }}
            className={`h-12 w-full cursor-pointer appearance-none rounded-xl border-2 border-gray-200 bg-white pl-10 pr-10 text-[15px] font-medium dark:border-gray-800 dark:bg-gray-900 ${FOCUS_RING}`}
          >
            {origin.mine ? (
              <option value="me">Near you</option>
            ) : (
              <option value="locate">Use my location</option>
            )}
            {PLACES.map((place, index) => (
              <option key={place.name} value={index}>
                Near {place.name}
              </option>
            ))}
          </select>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className="pointer-events-none absolute right-3.5 text-gray-500"
          />
        </label>
      </div>
      {problem && (
        <p role="status" className="mt-1.5 text-xs text-gray-600 dark:text-gray-400">
          {problem}, so the list starts from {origin.name}.
        </p>
      )}

      <div
        role="group"
        aria-label="Type of food"
        className="-mx-1 mt-3 flex gap-1 overflow-x-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {TRUCK_CATEGORIES.map((category) => {
          const { label, food, tile } = CUISINES[category];
          const active = cuisine === category;
          return (
            <button
              key={category}
              type="button"
              aria-pressed={active}
              onClick={() => setCuisine(active ? null : category)}
              className={`truck-cuisine group grid min-w-[4.5rem] shrink-0 cursor-pointer content-start justify-items-center gap-1.5 rounded-xl px-1.5 py-1 text-[12.5px] whitespace-nowrap ${FOCUS_RING} ${
                active
                  ? 'font-bold text-gray-900 dark:text-gray-100'
                  : 'font-medium text-gray-600 dark:text-gray-400'
              }`}
            >
              <span
                className={`grid size-14 place-items-center rounded-full border-2 transition-transform group-hover:-rotate-6 ${
                  active ? 'border-gray-900 dark:border-gray-100' : 'border-transparent'
                }`}
                style={{ background: tile }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- a small static SVG */}
                <img src={`/food-trucks/food/${food}.svg`} alt="" width={34} height={34} />
              </span>
              {label}
            </button>
          );
        })}
      </div>

      <div className="mt-3">
        <div
          role="group"
          aria-label="Pick a day"
          // On a phone the strip runs off the edge, and the fade says it scrolls
          className="-mr-3 flex min-w-0 gap-1.5 overflow-x-auto pr-3 [mask-image:linear-gradient(to_right,#000_85%,transparent)] [scrollbar-width:none] sm:mr-0 sm:pr-0 sm:[mask-image:none] [&::-webkit-scrollbar]:hidden"
        >
          {strip.map((day, index) => {
            const active = day === date;
            const { weekday, monthDay } = dayParts(day);
            const quiet = counts.get(day) === 0;
            const holiday = holidayName(day);
            const pill = (
              <button
                key={day}
                type="button"
                aria-pressed={active}
                onClick={() => pickDay(day)}
                className={`shrink-0 cursor-pointer rounded-full border px-3.5 py-1.5 text-sm font-medium whitespace-nowrap ${FOCUS_RING} ${
                  active
                    ? 'border-gray-900 bg-gray-900 text-white dark:border-gray-100 dark:bg-gray-100 dark:text-gray-900'
                    : `border-gray-200 bg-white hover:border-brand-400 dark:border-gray-800 dark:bg-gray-900 ${quiet ? 'text-gray-500' : 'text-gray-800 dark:text-gray-200'}`
                }`}
              >
                {index === 0
                  ? 'Today'
                  : (holiday ?? `${weekday.slice(0, 3)} ${monthDay.split(' ')[1]}`)}
              </button>
            );
            return holiday ? (
              <Tooltip
                key={day}
                underline={false}
                className="shrink-0 rounded-full"
                content={`${formatDay(day)}. Many trucks take the day off, so check before you go.`}
              >
                {pill}
              </Tooltip>
            ) : (
              pill
            );
          })}
          {lastDay > strip[strip.length - 1] && (
            <label
              className={`relative inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium whitespace-nowrap focus-within:ring-2 focus-within:ring-brand-500 ${
                date > strip[strip.length - 1]
                  ? 'border-gray-900 bg-gray-900 text-white dark:border-gray-100 dark:bg-gray-100 dark:text-gray-900'
                  : 'border-gray-200 bg-white text-gray-800 hover:border-brand-400 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-200'
              }`}
            >
              <CalendarDays size={14} aria-hidden="true" />
              {date > strip[strip.length - 1]
                ? formatDay(date).replace(/^(\w{3})\w*,/, '$1,')
                : 'Pick a date'}
              <input
                type="date"
                aria-label="Pick a later date"
                min={addDays(strip[strip.length - 1], 1)}
                max={lastDay}
                value={date > strip[strip.length - 1] ? date : ''}
                onChange={(event) => event.target.value && pickDay(event.target.value)}
                className="truck-date-input"
              />
            </label>
          )}
        </div>
      </div>

      {plan.holiday && (
        <p className="mt-4 text-sm font-medium text-amber-800 dark:text-amber-300">
          {formatDay(date)} is a holiday. Many trucks close, so check before you go.
        </p>
      )}

      {/* Open now sits with the count it changes */}
      <div className="mt-5 mb-3 flex items-center justify-between gap-3">
        {live.length > 0 && (
          <h2
            aria-live="polite"
            className="min-w-0 font-display text-xl font-semibold text-gray-900 dark:text-gray-100"
          >
            {/* Counts what's listed: with Open now off, that includes the trucks opening later */}
            {`${live.length} ${what ?? (live.length === 1 ? 'truck' : 'trucks')} `}
            {isToday ? (openNow ? 'open now' : 'out today') : `on ${formatDay(date)}`}
          </h2>
        )}
        {isToday && (
          <button
            type="button"
            aria-pressed={openOnly}
            onClick={() => setOpenOnly(!openOnly)}
            className={`truck-toggle mt-1 ml-auto inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-full py-1 text-sm font-semibold text-gray-900 dark:text-gray-100 ${FOCUS_RING}`}
          >
            <span aria-hidden="true" className="truck-switch" />
            Open now
          </button>
        )}
      </div>
      {live.length > 0 && (
        <p className="-mt-2 mb-3 text-sm text-gray-600 dark:text-gray-400">
          {isToday && !openNow && openCount < live.length && `${openCount} open now, `}
          nearest to {origin.name} first
        </p>
      )}

      {live.length > 0 ? (
        <CardGrid items={live} logos={data.logos} onOpen={openCard} />
      ) : (
        <EmptyDay
          message={
            openNow
              ? `No ${what ?? 'trucks'} open right now`
              : unconfirmed.length > 0
                ? `No ${what ?? 'trucks'} posted for ${isToday ? 'today' : formatDay(date)}`
                : `No ${what ?? 'trucks'} out ${isToday ? 'today' : `on ${formatDay(date)}`}`
          }
          hint={
            words.length > 0 && found.length === 0 && elsewhere.length === 0
              ? 'None of the trucks we follow match that. Try a food, like tacos or pizza.'
              : unconfirmed.length > 0 && !openNow
                ? `The ones below usually come out on ${dayParts(date).weekday}s, but check first.`
                : 'Many trucks only post a few days ahead.'
          }
          ways={[
            openNow && laterCount
              ? { label: `Show ${laterCount} more out today`, act: () => setOpenOnly(false) }
              : null,
            openNow && !laterCount && unconfirmed.length
              ? { label: `Show ${unconfirmed.length} that may open`, act: () => setOpenOnly(false) }
              : null,
            words.length || cuisine ? { label: 'Clear search', act: clearSearch } : null,
            date < lastDay
              ? { label: 'Try the next day', act: () => pickDay(addDays(date, 1)) }
              : null,
          ]}
        />
      )}

      {done.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={showDone}
            onClick={() => setShowDone(!showDone)}
            className="mt-4 min-h-9 cursor-pointer text-sm truck-link"
          >
            {showDone ? 'Hide' : 'Show'} {done.length} that finished earlier
          </button>
          {showDone && (
            <div className="mt-2">
              <CardGrid items={done} logos={data.logos} onOpen={openCard} />
            </div>
          )}
        </>
      )}

      {unconfirmed.length > 0 && !openNow && (
        <section aria-labelledby="usually-out" className="mt-8">
          <h2
            id="usually-out"
            className="font-display text-xl font-semibold text-gray-900 dark:text-gray-100"
          >
            {`${unconfirmed.length} ${what ?? (unconfirmed.length === 1 ? 'truck' : 'trucks')} usually out on ${dayParts(date).weekday}s`}
          </h2>
          <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
            These are their usual hours. Many trucks close or change them on {holidayName(date)}, so
            check before you go.
          </p>
          <CardGrid items={unconfirmed} logos={data.logos} onOpen={openCard} />
        </section>
      )}

      {elsewhere.length > 0 && (
        <section aria-labelledby="other-days" className="mt-8">
          <h2
            id="other-days"
            className="font-display text-xl font-semibold text-gray-900 dark:text-gray-100"
          >
            On other days
          </h2>
          <TruckDirectory
            rows={elsewhere}
            logos={data.logos}
            today={today}
            rare={rare}
            onOpen={(row) => openRow(row, words)}
          />
        </section>
      )}

      {visits.length > 0 && (
        <section aria-labelledby="passing-through" className="mt-10">
          <h2
            id="passing-through"
            className="font-display text-xl font-semibold text-gray-900 dark:text-gray-100"
          >
            Passing through
          </h2>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Trucks that only come to Asheville now and then.
          </p>
          <ul className="mt-3 grid gap-3.5 sm:grid-cols-[repeat(auto-fill,minmax(20rem,1fr))]">
            {visits.map(({ truck, stop }) => {
              const { weekday, monthDay } = dayParts(stop.date);
              return (
                <li key={truck.key} className="flex">
                  <button
                    type="button"
                    onClick={() => setSheet({ key: cardName(truck.name), date: stop.date, truck })}
                    className={`truck-ticket ${FOCUS_RING}`}
                  >
                    <span className="truck-ticket-stub">
                      <small>{stop.date === today ? 'Today' : weekday.slice(0, 3)}</small>
                      <strong>{monthDay.split(' ')[1]}</strong>
                    </span>
                    <span className="min-w-0 py-3.5 pr-1 pl-4 text-left">
                      <b className="block text-[17px]">{truck.name}</b>
                      {truck.serves && <span className="block text-sm">{truck.serves}</span>}
                      <span className="block text-sm">
                        {stop.place.name}
                        {otherTown(stop.place) && `, ${otherTown(stop.place)}`}
                      </span>
                      <span className="block text-sm font-semibold">
                        {formatHours(stop.start, stop.end) ?? 'Time not listed'}
                      </span>
                    </span>
                    <TicketPicture truck={truck} logos={data.logos} />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="mt-10 text-center">
        <button
          type="button"
          aria-expanded={browse}
          onClick={() => setBrowse(!browse)}
          className={`cursor-pointer rounded-full border-2 border-gray-900 bg-white px-5 py-2.5 font-semibold text-gray-900 dark:border-gray-100 dark:bg-gray-900 dark:text-gray-100 ${FOCUS_RING}`}
        >
          {browse ? 'Hide the list of trucks' : `Browse all ${data.trucks.length} trucks`}
        </button>
      </div>
      {browse && (
        <TruckDirectory
          rows={data.trucks.map((truck) => ({
            name: truck.name,
            truck,
            out: nextOut.get(truck.key),
          }))}
          logos={data.logos}
          today={today}
          rare={rare}
          onOpen={(row) => openRow(row)}
        />
      )}

      {sheet && sheetCard && (
        <TruckSheet
          card={sheetCard}
          logos={data.logos}
          date={sheet.date}
          now={now}
          holiday={planFor(sheet.date).holiday}
          origin={origin.point}
          onClose={() => setSheet(null)}
        />
      )}
    </>
  );
}

/** A card on the page, with the visit it leads with */
interface Listed {
  card: DayCard;
  lead: ReturnType<typeof leadVisit>;
}

function CardGrid({
  items,
  logos,
  onOpen,
}: {
  items: Listed[];
  logos: Record<string, TruckLogo>;
  onOpen: (item: Listed) => void;
}) {
  return (
    <ul className="grid gap-3 sm:auto-rows-fr sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
      {items.map((item) => {
        const { card, lead } = item;
        const { place } = lead.visit;
        const more = new Set(card.visits.map((visit) => visit.place.name)).size - 1;
        return (
          <li key={card.key} className="flex min-w-0">
            <button
              type="button"
              onClick={() => onOpen(item)}
              className={`truck-card ${lead.state === 'done' ? 'opacity-55' : ''} ${FOCUS_RING}`}
            >
              <CardTile card={card} rare={lead.visit.rare} logos={logos} />
              <span className="grid min-w-0 content-center gap-1 px-3.5 py-3 text-left">
                <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <span className={pillClass(lead.state)}>{lead.label}</span>
                  {lead.miles !== null && (
                    <span className="text-[13px] font-semibold whitespace-nowrap text-gray-600 tabular-nums dark:text-gray-400">
                      {formatMiles(lead.miles)}
                    </span>
                  )}
                </span>
                <span className="mt-0.5 text-[17px] leading-tight font-bold text-gray-900 dark:text-gray-100">
                  {card.name}
                </span>
                {card.truck?.serves && (
                  <span className="text-sm text-gray-600 dark:text-gray-400">
                    {card.truck.serves}
                  </span>
                )}
                <span className="mt-0.5 text-[13.5px] text-gray-900 dark:text-gray-100">
                  {place.name}
                </span>
                {(otherTown(place) || more > 0) && (
                  <span className="-mt-1 text-[13px] text-gray-600 dark:text-gray-400">
                    {[otherTown(place), more > 0 && `${more} more ${more === 1 ? 'spot' : 'spots'}`]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function EmptyDay({
  message,
  hint,
  ways,
}: {
  message: string;
  hint: string;
  ways: ({ label: string; act: () => void } | null)[];
}) {
  return (
    <div className="mt-6 rounded-2xl border-2 border-dashed border-gray-200 bg-white px-6 py-8 text-center dark:border-gray-800 dark:bg-gray-900">
      {/* eslint-disable-next-line @next/next/no-img-element -- a small static SVG */}
      <img
        src="/food-trucks/food/fork-knife.svg"
        alt=""
        width={56}
        height={56}
        className="mx-auto mb-2"
      />
      <p className="text-lg font-semibold text-gray-900 dark:text-gray-100">{message}</p>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{hint}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {ways.map(
          (way) =>
            way && (
              <button
                key={way.label}
                type="button"
                onClick={way.act}
                className={`cursor-pointer rounded-full border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-800 hover:border-brand-400 dark:border-gray-700 dark:text-gray-200 ${FOCUS_RING}`}
              >
                {way.label}
              </button>
            )
        )}
      </div>
    </div>
  );
}

/** The card's left side: the truck's logo or photo, or its food on its cuisine's colour */
function CardTile({
  card,
  rare,
  logos,
}: {
  card: DayCard;
  rare: boolean;
  logos: Record<string, TruckLogo>;
}) {
  const picture = truckPicture(card.truck, card.category, logos);
  return (
    <span className="truck-tile" style={{ background: picture.bg }}>
      {rare && (
        <Tooltip underline={false} content={rareTip(card.truck)} className="truck-sticker">
          Rare visit
        </Tooltip>
      )}
      {/* eslint-disable-next-line @next/next/no-img-element -- a small static file */}
      <img
        src={picture.src}
        alt=""
        width={picture.logo ? 240 : 64}
        height={picture.logo ? 240 : 64}
        className={picture.logo ? 'truck-logo' : undefined}
        loading="lazy"
      />
    </span>
  );
}

function TicketPicture({ truck, logos }: { truck: FoodTruck; logos: Record<string, TruckLogo> }) {
  const picture = truckPicture(truck, truck.category, logos);
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a small static file
    <img
      src={picture.src}
      alt=""
      width={48}
      height={48}
      className={picture.logo ? 'mr-3 size-12 rounded-lg' : 'mr-3 -rotate-6'}
    />
  );
}
