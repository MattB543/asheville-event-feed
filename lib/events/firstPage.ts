import { unstable_cache } from 'next/cache';
import type { FirstEvent } from '@/components/FirstEvents';
import { createCursor, queryFilteredEvents, type DbEvent } from '@/lib/db/queries/events';
import { getEventScoreTier } from './scoreTier';
import { addDaysToDateString } from '@/lib/utils/dateFilters';
import { getDateStringEastern, getTodayStringEastern } from '@/lib/utils/timezone';

/** Enough for visitors who have many events hidden or collapsed */
const PAGE = 250;
/** The most one query takes. Should three days ever hold more, the list ends where the rows do */
const LOOK_AHEAD = 500;
const DAYS = 3;
/** On a quiet week, days past the third until there are this many */
const AT_LEAST = 30;

export interface FirstPage {
  events: DbEvent[];
  /** Where the feed's second page starts */
  nextCursor: string | null;
  totalCount: number;
  firstDays: FirstEvent[];
}

/**
 * What /events starts with: the feed's first page, and the top events of today and the next two
 * days for the plain list in the HTML. On a busy weekend those run past the page, so the ones
 * that do come along with it, or they'd vanish when the feed takes the list's place. The second
 * page has them again, among the events between.
 */
export function getFirstPage(): Promise<FirstPage> {
  const today = getTodayStringEastern();
  return unstable_cache(
    async () => {
      const { events, nextCursor, totalCount } = await queryFilteredEvents({ limit: LOOK_AHEAD });
      const top = events.filter(({ score }) => getEventScoreTier(score) !== 'hidden');
      const firstDays = new Set(pickFirstDays(top, today));
      return {
        events: events.filter((event, i) => i < PAGE || firstDays.has(event)),
        nextCursor: events.length > PAGE ? createCursor(events[PAGE - 1]) : nextCursor,
        totalCount,
        firstDays: [...firstDays].map((event) => ({
          id: event.id,
          title: event.title,
          startDate: event.startDate.toISOString(),
          timeUnknown: event.timeUnknown,
          location: event.location,
          organizer: event.organizer,
          aiSummary: event.aiSummary,
          // Shown only without a summary, and cut to a few lines
          description: event.aiSummary ? null : event.description?.slice(0, 600),
          score: event.score,
        })),
      };
    },
    // Keyed by the Eastern date, or yesterday's events would still be listed after midnight
    ['events-first-page', today],
    { tags: ['events'], revalidate: 3600 }
  )();
}

/** `events` are in date order. */
function pickFirstDays<T extends { startDate: Date }>(events: T[], today: string): T[] {
  const end = addDaysToDateString(today, DAYS);
  return events.filter((event, i) => i < AT_LEAST || getDateStringEastern(event.startDate) < end);
}
