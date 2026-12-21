import { useState } from 'react';
import { isStopOpenNow, type EasternNow } from '@/lib/food-trucks/hours';
import type { TruckStop } from '@/lib/food-trucks/types';
import { dayName, dayParts, formatHours } from './format';
import type { RareVisit } from './rare';
import { DirectionsLink, TruckLine } from './TruckLine';

/** Visits shown before "See all N" */
const SHOWN = 6;
const SHOWN_ON_PHONE = 2;

/** The specials board under the awning: trucks that aren't here every week, and when they next are */
export default function RareBoard({
  visits,
  now,
  onPickStop,
}: {
  visits: RareVisit[];
  now: EasternNow;
  onPickStop: (stop: TruckStop) => void;
}) {
  const [all, setAll] = useState(false);
  if (visits.length === 0) return null;
  return (
    // A dark board in both themes
    <section aria-labelledby="rare-trucks" className="dark truck-board px-3 pt-9 pb-4 sm:px-5">
      <h2 id="rare-trucks" className="font-display text-2xl font-semibold sm:text-3xl">
        Not here every week
      </h2>
      <p className="text-sm text-gray-300">
        These trucks only come to Asheville now and then. Catch them while they&apos;re here.
      </p>
      <ul className="mt-3 grid gap-x-8 sm:grid-cols-2 xl:grid-cols-3">
        {(all ? visits : visits.slice(0, SHOWN)).map(({ truck, stop, also }, index) => (
          <li
            key={truck.key}
            className={`min-w-0 border-t border-dashed border-white/30 py-3 ${
              index >= SHOWN_ON_PHONE && !all ? 'max-sm:hidden' : ''
            }`}
          >
            <button type="button" onClick={() => onPickStop(stop)} className="truck-board-date">
              {dayName(stop.date, now.date)}
            </button>
            {/* The reason says it better than the truck's note */}
            <TruckLine
              name={truck.name}
              truck={{ ...truck, note: null }}
              hours={formatHours(stop.start, stop.end)}
              open={isStopOpenNow(stop, now)}
            >
              <DirectionsLink place={stop.place} name={stop.place.name} />
              <p className="text-sm text-gray-300">
                {truck.rare}
                {also && `. Also here ${dayParts(also).monthDay}`}
              </p>
            </TruckLine>
          </li>
        ))}
      </ul>
      {visits.length > SHOWN_ON_PHONE && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className={`min-h-10 cursor-pointer text-sm truck-link ${visits.length > SHOWN ? '' : 'sm:hidden'}`}
        >
          {all ? 'Show fewer' : `See all ${visits.length}`}
        </button>
      )}
    </section>
  );
}
