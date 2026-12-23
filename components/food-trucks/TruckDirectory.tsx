import type { FoodTruck, TruckLogo } from '@/lib/food-trucks/types';
import { addDays } from '@/lib/food-trucks/hours';
import { cardName } from './dayCards';
import { truckPicture } from './food';
import { dayParts } from './format';
import Tooltip from '@/components/ui/Tooltip';
import { rareTip, type RareTrucks } from './rare';
import TruckLinks from './TruckLinks';

/** Where a truck is next: the day and the place it's nearest to */
export interface NextOut {
  date: string;
  place: string;
}

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-900';

/** Trucks A to Z as small rows, each with where it's next; ones with nowhere to be go last */
export default function TruckDirectory({
  trucks,
  logos,
  next,
  today,
  rare,
  onOpen,
}: {
  trucks: FoodTruck[];
  logos: Record<string, TruckLogo>;
  /** By card key (cardName) */
  next: Map<string, NextOut>;
  today: string;
  rare: RareTrucks;
  /** Opens a truck's popup on that day */
  onOpen: (key: string, date: string) => void;
}) {
  const sorted = [...trucks].sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const placed = sorted.filter((truck) => next.has(cardName(truck.name)));
  const unplaced = sorted.filter((truck) => !next.has(cardName(truck.name)));

  const when = (date: string) => {
    if (date === today) return 'Today';
    if (date === addDays(today, 1)) return 'Tomorrow';
    const { weekday, monthDay } = dayParts(date);
    return `${weekday.slice(0, 3)}, ${monthDay.slice(0, 3)} ${monthDay.split(' ')[1]}`;
  };

  const rows = (list: FoodTruck[]) => (
    <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {list.map((truck) => {
        const out = next.get(cardName(truck.name));
        const picture = truckPicture(truck, truck.category, logos);
        const body = (
          <>
            <span
              className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-lg"
              style={{ background: picture.bg }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a small static file */}
              <img
                src={picture.src}
                alt=""
                width={picture.logo ? 56 : 32}
                height={picture.logo ? 56 : 32}
                loading="lazy"
                className={picture.logo ? 'size-14 object-contain' : 'size-8'}
              />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-gray-900 dark:text-gray-100">
                {truck.name}
                {rare.has(truck.key) && (
                  <Tooltip
                    underline={false}
                    content={rareTip(truck)}
                    className="ml-1.5 align-middle text-xs font-semibold text-amber-800 dark:text-amber-300"
                  >
                    Rare
                  </Tooltip>
                )}
              </span>
              <span className="block text-sm text-gray-600 dark:text-gray-400">
                {truck.serves ?? truck.category}
              </span>
              {!out && (
                <span className="-mb-1 -ml-2 flex">
                  <TruckLinks truck={truck} show="icons" />
                </span>
              )}
              {out && (
                <span className="block text-sm text-gray-800 dark:text-gray-200">
                  <b className="font-semibold">{when(out.date)}</b> at {out.place}
                </span>
              )}
            </span>
          </>
        );
        const row =
          'flex w-full min-w-0 items-center gap-3 rounded-xl border border-gray-200 bg-white p-2 text-left dark:border-gray-800 dark:bg-gray-900';
        return (
          <li key={truck.key} className="flex min-w-0">
            {out ? (
              <button
                type="button"
                onClick={() => onOpen(cardName(truck.name), out.date)}
                className={`${row} cursor-pointer hover:border-gray-300 dark:hover:border-gray-700 ${FOCUS_RING}`}
              >
                {body}
              </button>
            ) : (
              <div className={row}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      {placed.length > 0 && rows(placed)}
      {unplaced.length > 0 && (
        <>
          {/* Alone, they need no heading of their own under the section's */}
          {placed.length > 0 && (
            <h3 className="mt-8 text-lg font-semibold text-gray-900 dark:text-gray-100">
              No stops posted right now
            </h3>
          )}
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
            {placed.length === 0 && 'No stops posted right now. '}
            Check the truck&apos;s own page to see where it&apos;ll be next.
          </p>
          {rows(unplaced)}
        </>
      )}
    </>
  );
}
