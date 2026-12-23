import type { TruckLogo } from '@/lib/food-trucks/types';
import { addDays } from '@/lib/food-trucks/hours';
import { truckPicture } from './food';
import { dayParts, usualPlace } from './format';
import Tooltip from '@/components/ui/Tooltip';
import { rareTip, type RareTrucks } from './rare';
import type { TruckRow } from './search';

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-900';

/** Trucks A to Z as small rows, each with where it's next; ones with nowhere to be go last */
export default function TruckDirectory({
  rows,
  logos,
  today,
  rare,
  onOpen,
}: {
  rows: TruckRow[];
  logos: Record<string, TruckLogo>;
  today: string;
  rare: RareTrucks;
  onOpen: (row: TruckRow) => void;
}) {
  const sorted = [...rows].sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const placed = sorted.filter((row) => row.out);
  const unplaced = sorted.filter((row) => !row.out);

  const when = (date: string) => {
    if (date === today) return 'Today';
    if (date === addDays(today, 1)) return 'Tomorrow';
    const { weekday, monthDay } = dayParts(date);
    return `${weekday.slice(0, 3)}, ${monthDay.slice(0, 3)} ${monthDay.split(' ')[1]}`;
  };

  const list = (items: TruckRow[]) => (
    <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((row) => {
        const { name, truck, out } = row;
        const category = truck?.category ?? 'Everything else';
        const picture = truckPicture(truck, category, logos);
        const usual = truck && usualPlace(truck);
        return (
          <li key={truck?.key ?? name} className="flex min-w-0">
            <button
              type="button"
              onClick={() => onOpen(row)}
              className={`flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-xl border border-gray-200 bg-white p-2 text-left hover:border-gray-300 dark:border-gray-800 dark:bg-gray-900 dark:hover:border-gray-700 ${FOCUS_RING}`}
            >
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
                  {name}
                  {truck && rare.has(truck.key) && (
                    <Tooltip
                      underline={false}
                      content={rareTip(truck)}
                      className="ml-1.5 align-middle text-xs font-semibold text-amber-800 dark:text-amber-300"
                    >
                      Rare
                    </Tooltip>
                  )}
                </span>
                {truck && (
                  <span className="block text-sm text-gray-600 dark:text-gray-400">
                    {truck.serves ?? category}
                  </span>
                )}
                {out ? (
                  <span className="block text-sm text-gray-800 dark:text-gray-200">
                    <b className="font-semibold">{when(out.date)}</b> at {out.place.name}
                  </span>
                ) : (
                  usual && (
                    <span className="block text-sm text-gray-800 dark:text-gray-200">
                      Usually at {usual}
                    </span>
                  )
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      {placed.length > 0 && list(placed)}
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
            Open a truck to find its own page, which may say where it&apos;ll be next.
          </p>
          {list(unplaced)}
        </>
      )}
    </>
  );
}
