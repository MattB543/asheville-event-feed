import { unstable_cache } from 'next/cache';
import type { FirstEvent } from '@/components/FirstEvents';
import { queryFilteredEvents } from '@/lib/db/queries/events';
import { TOP_EVENT_SCORE } from './scoreTier';
import { addDaysToDateString } from '@/lib/utils/dateFilters';
import { getDateStringEastern, getTodayStringEastern } from '@/lib/utils/timezone';

const DAYS = 3;
/** On a quiet week, days past the third until there are this many */
const AT_LEAST = 30;
// The busiest three days so far (New Year's Eve) had about 110
const AT_MOST = 200;

/** The top events of today and the next two days, for the plain list in the HTML of /events. */
export function getFirstDays(): Promise<FirstEvent[]> {
  const today = getTodayStringEastern();
  return unstable_cache(
    async () => {
      const { events } = await queryFilteredEvents({ minScore: TOP_EVENT_SCORE, limit: AT_MOST });
      return pickFirstDays(events, today).map((event) => ({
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
      }));
    },
    // Keyed by the Eastern date, or yesterday's events would still be listed after midnight
    ['events-first-days', today],
    { tags: ['events'], revalidate: 3600 }
  )();
}

/** `events` are in date order. */
export function pickFirstDays<T extends { startDate: Date }>(events: T[], today: string): T[] {
  const end = addDaysToDateString(today, DAYS);
  return events.filter((event, i) => i < AT_LEAST || getDateStringEastern(event.startDate) < end);
}
