import { and, eq, sql } from 'drizzle-orm';
import { events } from './schema';

/**
 * No description, or a blank one, as JavaScript's trim() sees it: spaces, line breaks and no-break
 * spaces, which Postgres's trim() and \s would each miss some of.
 */
export const noDescription = sql`coalesce(${events.description}, '') !~ '[^\\s\\u00a0]'`;

/**
 * The event still has the title and description its summary was written from. The AI takes a while,
 * and a scrape or an admin may change the event meanwhile; its next run then starts from the new text.
 */
export function textUnchanged(event: { id: string; title: string; description: string | null }) {
  return and(
    eq(events.id, event.id),
    eq(events.title, event.title),
    sql`${events.description} IS NOT DISTINCT FROM ${event.description}`
  );
}

// The AI cron runs every 3 hours and skips events that have started; an hour to spare
const AI_CRON_REACH_MS = 4 * 60 * 60 * 1000;

/** Whether the AI cron will still get to an event before it starts. */
export function aiCronWillReach(startDate: Date): boolean {
  return startDate.getTime() - Date.now() > AI_CRON_REACH_MS;
}

/**
 * Has the AI cron write an event's summary (and the embedding made from it) again: for when text
 * it was written without arrives. The retry wait is dropped too, or a row that had failed could
 * sit without a summary for days. An event that starts too soon keeps what it has, since clearing
 * it would lose it for good.
 */
export function redoSummary(startDate: Date) {
  if (!aiCronWillReach(startDate)) return {};
  return { aiSummary: null, embedding: null, aiAttempts: 0, aiNextAttemptAt: null };
}
