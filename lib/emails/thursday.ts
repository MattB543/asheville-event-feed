/**
 * One issue of the Thursday email, from the database: this week's rankings, less what earlier
 * issues had and what an admin dropped at /admin/emails. Both are kept with the holiday pages' hand
 * edits, under the issue's own name: its picks, and the dropped ones as hidden.
 */

import { and, asc, eq, inArray, like, lte } from 'drizzle-orm';
import { db } from '@/lib/db';
import { queryTop30CategoryEvents, TOP30_MAX_CANDIDATES } from '@/lib/db/queries/events';
import { events, seasonPicks, top30Ranks } from '@/lib/db/schema';
import { addDaysToDateString } from '@/lib/utils/dateFilters';
import { titleKey } from './match';
import { issueWindow, pickThursday, type ThursdayPick } from './picks';

// The part of the saved "Meet people" ranking the Top 30 page shows
const GOOD_ALONE_RANK = 30;
// A weekly event can be picked again after four other issues
const REPEAT_DAYS = 28;

// The dates in these sort as text
const issueKey = (issueDate: string) => `thursday-${issueDate}`;

export interface ThursdayIssue {
  picks: ThursdayPick[];
  dropped: { id: string; title: string }[];
}

export async function loadThursdayIssue(issueDate: string): Promise<ThursdayIssue> {
  const key = issueKey(issueDate);
  // That weekend's events only, so a quiet day still has enough of them
  const ranked = (category: 'overall' | 'weird' | 'social') =>
    queryTop30CategoryEvents(category, TOP30_MAX_CANDIDATES, issueWindow(issueDate));
  const [overall, weird, social, goodAlone, kept] = await Promise.all([
    ranked('overall'),
    ranked('weird'),
    ranked('social'),
    db
      .select({ id: events.id })
      .from(top30Ranks)
      .innerJoin(events, and(eq(events.id, top30Ranks.eventId), eq(events.title, top30Ranks.title)))
      .where(and(eq(top30Ranks.category, 'social'), lte(top30Ranks.rank, GOOD_ALONE_RANK))),
    db
      .select({
        season: seasonPicks.season,
        hidden: seasonPicks.hidden,
        id: events.id,
        title: events.title,
      })
      .from(seasonPicks)
      .innerJoin(events, eq(events.id, seasonPicks.eventId))
      .where(like(seasonPicks.season, issueKey('%')))
      .orderBy(asc(seasonPicks.updatedAt)),
  ]);
  const dropped = kept.filter(({ season, hidden }) => season === key && hidden);
  const chosen = kept.filter(({ season, hidden }) => season === key && !hidden);
  const earlier = kept.filter(({ season, hidden }) => season < key && !hidden);
  const repeatKey = issueKey(addDaysToDateString(issueDate, -REPEAT_DAYS));
  const recent = earlier.filter(({ season }) => season >= repeatKey);
  return {
    picks: pickThursday(
      { overall, weird, social, goodAlone: new Set(goodAlone.map(({ id }) => id)) },
      issueDate,
      {
        ids: new Set([...earlier, ...dropped].map(({ id }) => id)),
        titles: new Set(recent.map(({ title }) => titleKey(title))),
      },
      chosen.length > 0 ? new Set(chosen.map(({ id }) => id)) : undefined
    ),
    dropped: dropped.map(({ id, title }) => ({ id, title })),
  };
}

/** Keep an issue's picks as it goes out: a second run sends the same ones, and later issues others. */
export async function recordPicks(issueDate: string, picks: ThursdayPick[]): Promise<void> {
  if (picks.length === 0) return;
  await db
    .insert(seasonPicks)
    .values(picks.map(({ event }) => ({ season: issueKey(issueDate), eventId: event.id })))
    .onConflictDoNothing();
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
