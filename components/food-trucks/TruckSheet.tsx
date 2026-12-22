'use client';

import { useEffect, useRef } from 'react';
import { Clock, MapPin, X } from 'lucide-react';
import type { EasternNow } from '@/lib/food-trucks/hours';
import {
  formatMiles,
  visitMiles,
  visitStatus,
  type DayCard,
  type Point,
  type VisitState,
} from './dayCards';
import { CUISINES, foodPicture } from './food';
import { directionsUrl, formatDay, formatHours } from './format';
import TruckLinks, { hasLinks } from './TruckLinks';

const PILL: Record<VisitState, string> = {
  open: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300',
  closing: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300',
  later: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  unknown: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  done: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400',
};
export const pillClass = (state: VisitState) =>
  `inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${PILL[state]}`;

/** A truck's popup: where it is that day, nearest first, with its hours and links */
export default function TruckSheet({
  card,
  date,
  now,
  holiday,
  origin,
  onClose,
}: {
  card: DayCard;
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
    return () => dialog.close();
  }, []);

  const { truck } = card;
  const visits = card.visits
    .map((visit) => ({
      visit,
      miles: visitMiles(visit, origin),
      ...visitStatus(visit, now, holiday),
    }))
    .sort((a, b) => (a.miles ?? Infinity) - (b.miles ?? Infinity));
  const rare = card.visits.some((visit) => visit.rare) ? truck?.rare : null;
  const sources = [
    ...new Map(card.visits.flatMap((v) => v.sources).map((s) => [s.name, s])).values(),
  ];

  return (
    <dialog
      ref={ref}
      aria-labelledby="truck-sheet-title"
      onClose={onClose}
      // A click on the backdrop lands on the dialog itself
      onClick={(event) => event.target === ref.current && ref.current.close()}
      className="truck-sheet"
    >
      <div className="flex max-h-[inherit] flex-col">
        <div
          className="truck-tile relative h-32 shrink-0"
          style={{ background: CUISINES[card.category].tile }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a small static SVG */}
          <img
            src={foodPicture(truck?.serves ?? null, card.category)}
            alt=""
            width={88}
            height={88}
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
        <div className="overflow-y-auto px-5 pt-4 pb-6">
          <h2
            id="truck-sheet-title"
            className="font-display text-2xl leading-tight font-bold text-gray-900 dark:text-gray-100"
          >
            {card.name}
          </h2>
          {truck?.serves && (
            <p className="mt-1 text-[15px] text-gray-600 dark:text-gray-400">{truck.serves}</p>
          )}
          {rare && (
            <p className="mt-1 text-sm font-medium text-amber-800 dark:text-amber-300">{rare}</p>
          )}

          <p className="mt-4 text-sm font-semibold text-gray-900 dark:text-gray-100">
            {formatDay(date)}
          </p>
          <ul className="mt-2 grid gap-2.5 rounded-xl bg-gray-50 p-3.5 dark:bg-gray-800/60">
            {visits.map(({ visit, miles, state, label }, index) => (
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
                    {visit.place.town &&
                      !visit.place.name.includes(visit.place.town) &&
                      `, ${visit.place.town}`}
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
                    {!visit.isStop && (
                      <span className="text-gray-600 dark:text-gray-400"> at its usual spot</span>
                    )}
                  </span>
                  {visit.date === now.date && <span className={pillClass(state)}>{label}</span>}
                </span>
              </li>
            ))}
          </ul>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <a
              href={directionsUrl(visits[0].visit.place)}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-full bg-gray-900 px-4 py-2 text-sm font-semibold text-white dark:bg-gray-100 dark:text-gray-900"
            >
              Directions
            </a>
            {truck && <TruckLinks truck={truck} />}
          </div>
          {truck?.note && (
            <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">{truck.note}</p>
          )}
          {/* A truck with no links of its own still gets one, to who listed it */}
          {!(truck && hasLinks(truck)) && sources.length > 0 && (
            <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">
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
          <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
            Plans change with the weather, so check the truck&apos;s page before a long drive.
          </p>
        </div>
      </div>
    </dialog>
  );
}
