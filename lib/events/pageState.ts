import { getDateStringEastern, getTodayStringEastern } from '@/lib/utils/timezone';

/** What an event's own page has to tell a visitor about it. */
export type EventPageState = 'upcoming' | 'past' | 'inactive';

interface DatedEvent {
  startDate: Date;
  recurringEndDate: Date | null;
  deadAt: Date | null;
}

/** The last day the listing covers: the end of its run when we have one, else its start. */
export function lastListedDate(event: Pick<DatedEvent, 'startDate' | 'recurringEndDate'>): Date {
  // An end before the start is left over from an earlier run of the same row
  return event.recurringEndDate && event.recurringEndDate > event.startDate
    ? event.recurringEndDate
    : event.startDate;
}

/**
 * Whether an event is still ahead, by its Eastern day: today's events count as upcoming, since
 * most have no end time. "Past" is about the date we listed, not proof the event is over: the
 * scrape stores only the first day of many multi-day events.
 */
export function eventPageState(event: DatedEvent, today = getTodayStringEastern()): EventPageState {
  if (event.deadAt) return 'inactive';
  return getDateStringEastern(lastListedDate(event)) < today ? 'past' : 'upcoming';
}
