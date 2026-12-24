import { unstable_cache } from 'next/cache';
import { queryFilteredEvents } from '@/lib/db/queries/events';
import { sameEventKey } from '@/lib/events/discoverPicks';
import { getWeekendDays } from '@/lib/utils/dateFilters';
import { hasNoTime } from '@/lib/utils/deduplication';
import { nextImageSrc } from '@/lib/utils/eventImages';
import { generateEventSlug } from '@/lib/utils/slugify';
import {
  formatDateEastern,
  getDateStringEastern,
  getTodayStringEastern,
  parseAsEastern,
} from '@/lib/utils/timezone';
import { venueLine } from '@/lib/utils/venueName';

/** How many of a day's events are cards; the rest are one line each */
const BEST_PER_DAY = 6;
/** Listings have no end time, so an event this long past its start is taken to be over */
const OVER_AFTER_MS = 3 * 60 * 60 * 1000;

/** One listing, as it is cached: dates as strings, and only what the page needs */
export interface WeekendRow {
  id: string;
  title: string;
  startDate: string;
  timeUnknown: boolean | null;
  location: string | null;
  organizer: string | null;
  price: string | null;
  /** One next/image takes, or null */
  imageUrl: string | null;
  aiSummary: string | null;
  score: number | null;
}

/** One event on one day, with a link for each time it starts */
export interface WeekendEvent {
  title: string;
  venue: string;
  price: string | null;
  imageUrl: string | null;
  summary: string | null;
  /** `time` is null when the listing gives only the date */
  showings: { href: string; time: string | null }[];
}

export interface WeekendDay {
  /** YYYY-MM-DD */
  date: string;
  best: WeekendEvent[];
  rest: WeekendEvent[];
  /** Today's that are probably over */
  earlier: WeekendEvent[];
}

/** "Dec 26-28", or "Jan 30-Feb 1" across two months */
export function weekendRange(today?: string): string {
  const [friday, , sunday] = getWeekendDays(today);
  const label = (day: string) =>
    formatDateEastern(parseAsEastern(day, '12:00:00'), { month: 'short', day: 'numeric' });
  const [month, day] = label(sunday).split(' ');
  return `${label(friday)}-${label(friday).startsWith(month) ? day : label(sunday)}`;
}

/** Every event the feed lists for this weekend, from today on, for a visitor with no filters. */
export function getWeekendRows(): Promise<WeekendRow[]> {
  return unstable_cache(
    async () => {
      const rows: WeekendRow[] = [];
      let cursor: string | undefined;
      do {
        const page = await queryFilteredEvents({
          dateFilter: 'weekend',
          // Off, as in the feed until a visitor turns them on: a run is one row, on its first day
          showDailyEvents: false,
          limit: 500,
          cursor,
        });
        rows.push(
          ...page.events.map((event) => ({
            id: event.id,
            title: event.title,
            startDate: event.startDate.toISOString(),
            timeUnknown: event.timeUnknown,
            location: event.location,
            organizer: event.organizer,
            price: event.price,
            // Before it's cached: a few old rows hold the picture itself, and an entry over 2 MB fails
            imageUrl: nextImageSrc(event.imageUrl),
            aiSummary: event.aiSummary,
            score: event.score,
          }))
        );
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return rows;
    },
    // Keyed by the Eastern date, or a list cached on Sunday would still show on Monday
    ['this-weekend', getTodayStringEastern()],
    { tags: ['events'], revalidate: 3600 }
  )();
}

/** The days of this weekend that aren't over, each with its best events and then all the others. */
export function planWeekend(rows: WeekendRow[], now = new Date()): WeekendDay[] {
  const today = getDateStringEastern(now);
  const isOver = (row: WeekendRow) => {
    const startDate = new Date(row.startDate);
    return (
      !hasNoTime({ startDate, timeUnknown: row.timeUnknown }) &&
      now.getTime() - startDate.getTime() > OVER_AFTER_MS
    );
  };

  return getWeekendDays(today)
    .filter((date) => date >= today)
    .map((date) => {
      const onDay = rows
        .filter((row) => getDateStringEastern(new Date(row.startDate)) === date)
        .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id));
      const events = groupShowings(onDay.filter((row) => !isOver(row)));
      const score = (showings: WeekendRow[]) => Math.max(...showings.map((row) => row.score ?? 0));
      const best = [...events].sort((a, b) => score(b) - score(a)).slice(0, BEST_PER_DAY);
      return {
        date,
        best: best.map(toEvent),
        rest: events.filter((event) => !best.includes(event)).map(toEvent),
        earlier: groupShowings(onDay.filter(isOver)).map(toEvent),
      };
    });
}

/** Rows of the same event at different times of one day, together */
function groupShowings(rows: WeekendRow[]): WeekendRow[][] {
  const events = new Map<string, WeekendRow[]>();
  for (const row of rows) {
    const key = sameEventKey(row) ?? row.id;
    events.set(key, [...(events.get(key) ?? []), row]);
  }
  return [...events.values()];
}

function toEvent(showings: WeekendRow[]): WeekendEvent {
  const [first] = showings;
  // One showing can be free and the next not, so a price has to hold for them all
  const price = first.price?.trim();
  const samePrice = showings.every((row) => row.price?.trim() === price);
  return {
    title: first.title,
    // venueLine calls an event with neither "Online"
    venue: first.location || first.organizer ? venueLine(first) : '',
    price: price && samePrice && /^(free|\$\s*\d)/i.test(price) ? price : null,
    imageUrl: showings.find((row) => row.imageUrl)?.imageUrl ?? null,
    summary: showings.find((row) => row.aiSummary)?.aiSummary ?? null,
    showings: showings.map((row) => {
      const startDate = new Date(row.startDate);
      return {
        href: `/events/${generateEventSlug(row.title, startDate, row.id)}`,
        time: hasNoTime({ startDate, timeUnknown: row.timeUnknown })
          ? null
          : formatDateEastern(startDate, { hour: 'numeric', minute: '2-digit' }),
      };
    }),
  };
}
