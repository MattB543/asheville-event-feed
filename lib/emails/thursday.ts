/**
 * One issue of the Thursday email, from the database: this week's rankings, less what earlier
 * issues had and what an admin dropped at /admin/emails.
 */

import { and, asc, eq, inArray, lt, lte, max } from 'drizzle-orm';
import { db } from '@/lib/db';
import { queryTop30Events, TOP30_MAX_CANDIDATES } from '@/lib/db/queries/events';
import { emailAlertEvents, emailAlerts, events, seasonPicks, top30Ranks } from '@/lib/db/schema';
import { getDayBoundariesEastern } from '@/lib/utils/timezone';
import { titleKey } from './match';
import { pickThursday, type ThursdayPick } from './picks';

// The part of the saved "Meet people" ranking the Top 30 page shows
const GOOD_ALONE_RANK = 30;
// A weekly event can be picked again after four other issues
const REPEAT_MS = 28 * 24 * 60 * 60 * 1000;

/** Dropped picks are kept with the holiday pages' hand edits, under the issue's own name. */
const issueKey = (issueDate: string) => `thursday-${issueDate}`;

export interface ThursdayIssue {
  picks: ThursdayPick[];
  dropped: { id: string; title: string }[];
}

export async function loadThursdayIssue(issueDate: string): Promise<ThursdayIssue> {
  const issueDay = getDayBoundariesEastern(issueDate).start;
  const [rankings, goodAlone, earlier, dropped] = await Promise.all([
    queryTop30Events(TOP30_MAX_CANDIDATES),
    db
      .select({ id: events.id })
      .from(top30Ranks)
      .innerJoin(events, and(eq(events.id, top30Ranks.eventId), eq(events.title, top30Ranks.title)))
      .where(and(eq(top30Ranks.category, 'social'), lte(top30Ranks.rank, GOOD_ALONE_RANK))),
    db
      .select({ id: events.id, title: events.title, sentAt: max(emailAlertEvents.sentAt) })
      .from(emailAlertEvents)
      .innerJoin(emailAlerts, eq(emailAlerts.id, emailAlertEvents.alertId))
      .innerJoin(events, eq(events.id, emailAlertEvents.eventId))
      // Not this issue's own sends, or a second run the same day would pick five others
      .where(and(eq(emailAlerts.kind, 'thursday'), lt(emailAlertEvents.sentAt, issueDay)))
      .groupBy(events.id, events.title),
    db
      .select({ id: events.id, title: events.title })
      .from(seasonPicks)
      .innerJoin(events, eq(events.id, seasonPicks.eventId))
      .where(and(eq(seasonPicks.season, issueKey(issueDate)), eq(seasonPicks.hidden, true)))
      .orderBy(asc(seasonPicks.updatedAt)),
  ]);
  const recent = earlier.filter(
    ({ sentAt }) => sentAt && issueDay.getTime() - sentAt.getTime() < REPEAT_MS
  );
  return {
    picks: pickThursday(
      { ...rankings, goodAlone: new Set(goodAlone.map(({ id }) => id)) },
      issueDate,
      {
        ids: new Set([...earlier, ...dropped].map(({ id }) => id)),
        titles: new Set(recent.map(({ title }) => titleKey(title))),
      }
    ),
    dropped,
  };
}

/** Drop a pick from one issue (the next event takes its place), or put it back. */
export async function setDropped(
  issueDate: string,
  eventId: string,
  dropped: boolean
): Promise<void> {
  const season = issueKey(issueDate);
  if (!dropped) {
    await db
      .delete(seasonPicks)
      .where(and(eq(seasonPicks.season, season), inArray(seasonPicks.eventId, [eventId])));
    return;
  }
  await db
    .insert(seasonPicks)
    .values({ season, eventId, hidden: true })
    .onConflictDoUpdate({
      target: [seasonPicks.season, seasonPicks.eventId],
      set: { hidden: true, updatedAt: new Date() },
    });
}
