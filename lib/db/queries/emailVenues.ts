import { and } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import { db } from '@/lib/db';
import { listedEventConditions } from '@/lib/db/queries/events';
import { events } from '@/lib/db/schema';
import { cleanFilters } from '@/lib/emails/filters';
import { eventVenueKey, eventVenueName } from '@/lib/emails/place';
import { getStartOfTodayEastern } from '@/lib/utils/timezone';

// Fewer upcoming events than this is more often a one-off address than a venue
const MIN_EVENTS = 3;

/** The venues with a few upcoming events, by the name most of their listings use, A to Z. */
export const getEmailVenues = unstable_cache(
  async (): Promise<string[]> => {
    const rows = await db
      .select({ title: events.title, organizer: events.organizer, location: events.location })
      .from(events)
      .where(and(...listedEventConditions(getStartOfTodayEastern(), [])));
    const venues = new Map<string, Map<string, number>>();
    for (const row of rows) {
      const key = eventVenueKey(row);
      const name = eventVenueName(row);
      if (!key || !name || !cleanFilters({ venue: name })) continue;
      const names = venues.get(key) ?? new Map<string, number>();
      names.set(name, (names.get(name) ?? 0) + 1);
      venues.set(key, names);
    }
    return [...venues.values()]
      .map((names) => [...names].sort((a, b) => b[1] - a[1]))
      .filter((names) => names.reduce((sum, [, count]) => sum + count, 0) >= MIN_EVENTS)
      .map(([[name]]) => name)
      .sort((a, b) => sortName(a).localeCompare(sortName(b)));
  },
  ['email-venues'],
  { tags: ['events'], revalidate: 3600 }
);

const sortName = (name: string) => name.replace(/^the\s+/i, '');
