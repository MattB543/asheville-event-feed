'use client';

import { useEffect, useRef } from 'react';
import { CalendarDays, Clock, Info, MapPin, Navigation, X } from 'lucide-react';
import { currentHours, reopensOn, type EasternNow } from '@/lib/food-trucks/hours';
import type { FoodTrucksData, TruckLogo } from '@/lib/food-trucks/types';
import {
  closesIn,
  formatMiles,
  isServing,
  rankVisits,
  type DayCard,
  type Point,
  type Visit,
  type VisitState,
} from './dayCards';
import { truckPicture } from './food';
import { directionsUrl, formatDay, formatHours, otherTown, usualPlace, weekHours } from './format';
import TruckLinks, { hasLinks } from './TruckLinks';
import TruckReviewLinks from './TruckReviews';

const PILL: Record<VisitState, string> = {
  open: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300',
  closing: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300',
  later: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  unknown: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  unconfirmed: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  done: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400',
};
export const pillClass = (state: VisitState) =>
  `inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${PILL[state]}`;

/**
 * A truck's popup: where it is that day, with its hours and links. A truck with no visits shows
 * where it usually parks, if anywhere.
 */
export default function TruckSheet({
  card,
  place,
  logos,
  reviews,
  date,
  now,
  holiday,
  origin,
  onClose,
}: {
  card: DayCard;
  /** The place shown on the card or row that opened it */
  place?: string;
  logos: Record<string, TruckLogo>;
  reviews: FoodTrucksData['reviews'];
  date: string;
  now: EasternNow;
  holiday: boolean;
  origin: Point;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    // The page behind stays put while the popup scrolls
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => {
      dialog.close();
      root.style.overflow = before;
    };
  }, []);

  const { truck } = card;
  const picture = truckPicture(truck, card.category, logos);
  const spot = truck?.usualSpot ?? null;
  const week = spot ? weekHours(currentHours(spot, date)) : [];
  const reopens = spot && reopensOn(spot, date);
  // The business's other truck can share the card
  const isOwn = (visit: Visit) => visit.truckKey === (truck?.key ?? null);
  // The place on what was tapped leads, so Directions goes there, unless the truck is done there
  const ranked = rankVisits(card, origin, now, holiday);
  const tapped = ranked.filter((v) => v.visit.place.name === place && v.state !== 'done');
  const visits = [...tapped, ...ranked.filter((v) => !tapped.includes(v))];
  const posted = visits.length > 0;
  const atSpot = card.visits.some((visit) => !visit.isStop && isOwn(visit));
  const alone = card.visits.every(isOwn);
  const goTo = posted ? visits[0].visit.place : spot;
  const rare = !posted || card.visits.some((visit) => visit.rare) ? truck?.rare : null;
  const sources = [
    ...new Map(card.visits.flatMap((v) => v.sources).map((s) => [s.name, s])).values(),
  ];

  return (
    <dialog
      ref={ref}
      aria-labelledby="truck-sheet-title"
      // In development React mounts it twice, and the first one's close arrives once it's open again
      onClose={() => !ref.current?.open && onClose()}
      // A click on the backdrop lands on the dialog itself
      onClick={(event) => event.target === ref.current && ref.current.close()}
      className="truck-sheet"
    >
      <div className="flex max-h-[inherit] flex-col">
        <div className="truck-tile relative h-32 shrink-0" style={{ background: picture.bg }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a small static file */}
          <img
            src={picture.src}
            alt=""
            width={picture.logo ? 112 : 88}
            height={picture.logo ? 112 : 88}
            className={picture.logo ? 'truck-logo rounded-xl' : undefined}
          />
          <button
            type="button"
            onClick={() => ref.current?.close()}
            aria-label="Close"
            className="absolute top-3 right-3 grid size-9 cursor-pointer place-items-center rounded-full bg-white/90 text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain px-5 pt-4 pb-5">
          <div className="flex items-start justify-between gap-3">
            <h2
              id="truck-sheet-title"
              className="font-display text-2xl leading-tight font-bold text-gray-900 dark:text-gray-100"
            >
              {card.name}
            </h2>
            {truck && <TruckLinks truck={truck} show="social" />}
          </div>
          {truck?.serves && (
            <p className="mt-1 text-[15px] text-gray-600 dark:text-gray-400">{truck.serves}</p>
          )}
          {truck && <TruckReviewLinks name={truck.name} reviews={reviews[truck.key]} />}
          {rare && (
            <p className="mt-1 text-sm font-medium text-amber-800 dark:text-amber-300">{rare}</p>
          )}
          {truck?.note && (
            <p className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:bg-amber-900/30 dark:text-amber-200">
              <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              {truck.note}
            </p>
          )}

          <p className="mt-4 text-sm font-semibold text-gray-900 dark:text-gray-100">
            {posted ? formatDay(date) : 'No stops posted right now'}
          </p>
          {!posted && !spot && (
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
              {truck && hasLinks(truck)
                ? "Its own page may say where it'll be next."
                : "Its next stop will be here once it's posted."}
            </p>
          )}
          {(posted || spot) && (
            <ul className="mt-2 grid gap-2.5 rounded-xl bg-gray-50 p-3.5 dark:bg-gray-800/60">
              {visits.map(({ visit, miles, state, label, minutesLeft }, index) => (
                <li
                  key={index}
                  className={`grid gap-1.5 text-[14.5px] ${index > 0 ? 'border-t border-dashed border-gray-300 pt-2.5 dark:border-gray-700' : ''}`}
                >
                  <span className="flex items-center gap-2.5">
                    <MapPin size={17} aria-hidden="true" className="shrink-0 text-[#d4623c]" />
                    <a
                      href={directionsUrl(visit.place)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 flex-1 text-gray-900 hover:underline dark:text-gray-100"
                    >
                      <span className="sr-only">Directions to </span>
                      {visit.place.name}
                      {otherTown(visit.place) && `, ${otherTown(visit.place)}`}
                    </a>
                    {miles !== null && (
                      <span className="text-[13px] font-semibold text-gray-600 tabular-nums dark:text-gray-400">
                        {formatMiles(miles)}
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-2.5">
                    <Clock size={17} aria-hidden="true" className="shrink-0 text-[#d4623c]" />
                    <span className="flex-1 text-gray-900 dark:text-gray-100">
                      <b className="font-semibold">
                        {formatHours(visit.start, visit.end) ?? 'Time not listed'}
                      </b>
                      {!visit.isStop && week.length === 0 && (
                        <span className="text-gray-600 dark:text-gray-400"> at its usual spot</span>
                      )}
                    </span>
                    {/* Last night's hours, still on after midnight, have yesterday's date */}
                    {(isServing(state) ||
                      state === 'unconfirmed' ||
                      (visit.date === now.date && state !== 'unknown')) && (
                      <span className={pillClass(state)}>
                        {/* The hours are beside it, so say how long is left */}
                        {state === 'open' && minutesLeft ? closesIn(minutesLeft) : label}
                      </span>
                    )}
                  </span>
                </li>
              ))}
              {truck && spot && (!atSpot || week.length > 0) && (
                <li
                  className={`flex items-start gap-2.5 text-[14.5px] text-gray-700 dark:text-gray-300 ${posted ? 'border-t border-dashed border-gray-300 pt-2.5 dark:border-gray-700' : ''}`}
                >
                  <CalendarDays
                    size={17}
                    aria-hidden="true"
                    className="mt-0.5 shrink-0 text-[#d4623c]"
                  />
                  <span className="min-w-0">
                    {atSpot ? (
                      <span className="block font-semibold text-gray-900 dark:text-gray-100">
                        {alone ? 'Usual hours' : `Usual hours at ${usualPlace(truck)}`}
                      </span>
                    ) : (
                      <a
                        href={directionsUrl(spot)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block font-semibold text-gray-900 hover:underline dark:text-gray-100"
                      >
                        Usually at {usualPlace(truck)}
                      </a>
                    )}
                    {reopens && <span className="block">Closed until {formatDay(reopens)}</span>}
                    {!atSpot && week.length === 0 && (
                      <span className="block">Hours not listed</span>
                    )}
                    {week.map((line) => (
                      <span key={line} className="block">
                        {line}
                      </span>
                    ))}
                  </span>
                </li>
              )}
            </ul>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {goTo && (
              <a
                href={directionsUrl(goTo)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-gray-900 px-4 text-sm font-semibold text-white dark:bg-gray-100 dark:text-gray-900"
              >
                <Navigation size={16} aria-hidden="true" />
                Directions
              </a>
            )}
            {truck && <TruckLinks truck={truck} show="buttons" />}
          </div>
          {/* A truck with no links of its own still gets one, to who listed it */}
          {!(truck && hasLinks(truck)) && sources.length > 0 && (
            <p className="mt-3 text-xs text-gray-600 dark:text-gray-400">
              Listed by{' '}
              {sources.map((source, index) => (
                <span key={source.name}>
                  {index > 0 && (index === sources.length - 1 ? ' and ' : ', ')}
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
          )}
          <p className="mt-4 text-[11px] text-gray-500 dark:text-gray-400">
            Plans change with the weather, so check the truck&apos;s page before a long drive.
          </p>
        </div>
      </div>
    </dialog>
  );
}
