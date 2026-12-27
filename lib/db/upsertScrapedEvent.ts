import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { db } from './index';
import { aiCronWillReach, noDescription } from './redoSummary';
import { events } from './schema';
import type { ScrapedEvent } from '@/lib/scrapers/types';
import type { LockedField } from '@/lib/events/edits';
import { FACEBOOK_CDN_LIKE, FACEBOOK_COPY_LIKE } from '@/lib/utils/eventImages';

/** Saves one scraped event by its URL. `inserted` is false when the URL was already stored. */
export async function upsertScrapedEvent(event: ScrapedEvent): Promise<{ inserted: boolean }> {
  // A different title on an existing URL is a different event there
  // (Mountain Xpress reuses event URLs; AVL Today links shared by
  // several listings rotate). Everything learned about the old one -
  // its description, price, image, AI enrichment, verification and
  // dead-link verdicts - is dropped so the new one is shown and
  // processed afresh. Manual moderation (hidden, score overrides)
  // stays. Date changes alone don't count: rolling events move their
  // date every run.
  // An admin-edited title is compared as the source had it.
  const newEvent = sql`COALESCE(${events.editedFields} ->> 'title', ${events.title}) IS DISTINCT FROM ${event.title}::text`;
  // Daily entries receive a fixed score. Switching cadence invalidates only
  // the derived score, leaving a curator or admin override in force.
  const previousScore = (column: AnyPgColumn) =>
    sql`CASE WHEN ${newEvent} OR ${events.recurringType} IS DISTINCT FROM ${event.recurringType ?? null}::text THEN NULL ELSE ${column} END`;
  const unlessNewEvent = (column: AnyPgColumn, fresh: SQL = sql`NULL`) =>
    sql`CASE WHEN ${newEvent} THEN ${fresh} ELSE ${column} END`;
  // Some sources send only spaces and line breaks, which must never replace real text
  const description = event.description?.trim() ? event.description : null;
  const firstDescription = description ? noDescription : sql`false`;
  // A summary written without a description only says that nothing more is known, so the
  // first description to arrive has it written again, unless the event is about to start
  const redoSummary = aiCronWillReach(event.startDate) ? firstDescription : sql`false`;
  const unlessNewText = (column: AnyPgColumn, fresh: SQL = sql`NULL`) =>
    sql`CASE WHEN ${newEvent} OR ${redoSummary} THEN ${fresh} ELSE ${column} END`;
  // A duplicate verdict was about the old title and start time. When either
  // changes (a reschedule, or a new event on the URL), the row is live again
  // and this run's dedup pass judges it afresh; if it still matches a row, it
  // is removed again. Otherwise a rescheduled event stays hidden behind a
  // stale copy that never moved.
  const dedupStale = sql`${newEvent} OR ${events.startDate} IS DISTINCT FROM ${event.startDate.toISOString()}::timestamptz`;
  // A field an admin edited stays as they left it, until a new event takes the URL
  const unlessEdited = (field: LockedField, column: AnyPgColumn, scraped: SQL) =>
    sql`CASE WHEN NOT (${newEvent}) AND ${events.editedFields} -> ${field}::text IS NOT NULL THEN ${column} ELSE ${scraped} END`;
  // A venue's own calendar takes over a row another source stored for the same page, and keeps it:
  // the other source's title and time would otherwise replace the venue's whenever a run has only
  // its copy (the venue's site was down, or the show has started).
  const venueOwned = event.source === 'VENUE_CALENDAR';
  const [row] = await db
    .insert(events)
    .values({
      sourceId: event.sourceId,
      source: event.source,
      title: event.title,
      description,
      startDate: event.startDate,
      recurringType: event.recurringType ?? null,
      recurringEndDate: event.recurringType ? (event.recurringEndDate ?? null) : null,
      location: event.location,
      zip: event.zip,
      organizer: event.organizer,
      price: event.price,
      url: event.url,
      imageUrl: event.imageUrl,
      tags: [], // Empty tags - AI job will populate
      interestedCount: event.interestedCount,
      goingCount: event.goingCount,
      timeUnknown: event.timeUnknown || false,
      lastSeenAt: new Date(),
    })
    .onConflictDoUpdate({
      target: events.url,
      setWhere: venueOwned ? undefined : sql`${events.source} <> 'VENUE_CALENDAR'`,
      set: {
        ...(venueOwned && { source: event.source, sourceId: event.sourceId }),
        // Record the stable ID on the first refresh of a legacy calendar URL.
        ...(((event.source === 'UDHARMA' && event.sourceId.startsWith('udharma-gc-')) ||
          (event.source === 'ASHEVILLE_ON_BIKES' && event.sourceId.startsWith('aob-ical-'))) && {
          sourceId: sql`CASE WHEN ${events.source}=${event.source} THEN ${event.sourceId} ELSE ${events.sourceId} END`,
        }),
        title: unlessEdited('title', events.title, sql`${event.title}::text`),
        // Keep the longer description — the verify cron fills thin
        // descriptions, so a raw re-scrape must not overwrite that with
        // shorter text
        description: sql`CASE WHEN ${newEvent} OR ${firstDescription} OR length(coalesce(${description}::text, '')) > length(coalesce(${events.description}, '')) THEN ${description}::text ELSE ${events.description} END`,
        startDate: event.startDate,
        recurringType: event.recurringType ?? null,
        recurringEndDate: event.recurringType ? (event.recurringEndDate ?? null) : null,
        // Moves with startDate, so a placeholder time never reads as a real one (or
        // the reverse). Many scrapers never set it; their undefined keeps the row's value.
        timeUnknown: sql`COALESCE(${event.timeUnknown ?? null}::boolean, CASE WHEN ${newEvent} THEN false ELSE ${events.timeUnknown} END)`,
        location: unlessEdited(
          'location',
          events.location,
          sql`COALESCE(NULLIF(trim(${event.location ?? null}::text), ''), ${events.location})`
        ),
        zip: sql`COALESCE(NULLIF(trim(${event.zip ?? null}::text), ''), ${events.zip})`,
        organizer: sql`COALESCE(NULLIF(trim(${event.organizer ?? null}::text), ''), ${events.organizer})`,
        // Don't let a null/Unknown scrape clobber a verified price
        price: unlessEdited(
          'price',
          events.price,
          sql`CASE WHEN ${newEvent} THEN ${event.price ?? null}::text WHEN NULLIF(trim(${event.price ?? null}::text), '') IS NULL OR lower(trim(${event.price ?? null}::text)) = 'unknown' THEN COALESCE(${events.price}, ${event.price ?? null}::text) ELSE ${event.price ?? null}::text END`
        ),
        imageUrl: unlessEdited(
          'imageUrl',
          events.imageUrl,
          // Our copy of a Facebook image outlasts the fresh Facebook link, which expires in days
          sql`CASE WHEN ${newEvent} THEN NULLIF(trim(${event.imageUrl ?? null}::text), '') WHEN ${events.imageUrl} LIKE ${FACEBOOK_COPY_LIKE} AND ${event.imageUrl ?? null}::text LIKE ${FACEBOOK_CDN_LIKE} THEN ${events.imageUrl} ELSE COALESCE(NULLIF(trim(${event.imageUrl ?? null}::text), ''), ${events.imageUrl}) END`
        ),
        interestedCount: event.interestedCount,
        goingCount: event.goingCount,
        lastSeenAt: new Date(),
        // Tags are otherwise NOT updated on conflict - preserves AI-generated tags
        tags: unlessNewEvent(events.tags, sql`'{}'::text[]`),
        aiSummary: unlessNewText(events.aiSummary),
        embedding: unlessNewText(events.embedding),
        score: previousScore(events.score),
        scoreRarity: previousScore(events.scoreRarity),
        scoreUnique: previousScore(events.scoreUnique),
        scoreMagnitude: previousScore(events.scoreMagnitude),
        scoreReason: previousScore(events.scoreReason),
        scoreAshevilleWeird: previousScore(events.scoreAshevilleWeird),
        scoreSocial: previousScore(events.scoreSocial),
        aiAttempts: unlessNewText(events.aiAttempts, sql`0`),
        aiNextAttemptAt: unlessNewText(events.aiNextAttemptAt),
        lastVerifiedAt: unlessNewEvent(events.lastVerifiedAt),
        verifyAttempts: unlessNewEvent(events.verifyAttempts, sql`0`),
        verifyNextAttemptAt: unlessNewEvent(events.verifyNextAttemptAt),
        // The scraper just saw this URL live with a new event on it
        deadAt: unlessNewEvent(events.deadAt),
        dedupedAt: sql`CASE WHEN ${dedupStale} THEN NULL ELSE ${events.dedupedAt} END`,
        editedFields: sql`CASE WHEN ${newEvent} THEN '{}'::jsonb ELSE ${events.editedFields} END`,
      },
    })
    // xmax = 0 only for a freshly inserted row; on the update path it holds
    // the locking transaction id. Costs no extra round trip.
    .returning({ inserted: sql<boolean>`(xmax = 0)` });
  return { inserted: row?.inserted ?? false };
}
