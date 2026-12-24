import { unstable_cache } from 'next/cache';
import { db } from '@/lib/db';
import { events } from '@/lib/db/schema';
import { and, asc, gte, sql, type InferSelectModel, type SQLWrapper } from 'drizzle-orm';
import { liveEvent } from '@/lib/db/liveEvent';
import { findSimilarEvents } from '@/lib/db/similaritySearch';
import { isListed, sameEventKey, type NextDate } from '@/lib/events/discoverPicks';
import { cleanTitle, generateEventSlug, parseEventSlug } from '@/lib/utils/slugify';
import { getDateStringEastern, getDayBoundariesEastern } from '@/lib/utils/timezone';

export type DbEvent = InferSelectModel<typeof events>;

export interface SimilarEvent {
  id: string;
  sourceId: string;
  source: string;
  title: string;
  description: string | null;
  aiSummary: string | null;
  startDate: string;
  location: string | null;
  organizer: string | null;
  price: string | null;
  url: string;
  imageUrl: string | null;
  tags: string[] | null;
  timeUnknown: boolean;
  recurringType: string | null;
  favoriteCount: number;
  score: number | null;
  similarity: number;
}

export interface SerializedEvent {
  id: string;
  sourceId: string;
  title: string;
  description: string | null;
  aiSummary: string | null;
  startDate: string;
  location: string | null;
  organizer: string | null;
  price: string | null;
  imageUrl: string | null;
  url: string;
  tags: string[] | null;
  source: string;
  timeUnknown: boolean;
  favoriteCount: number;
  // Score fields for admin/verified curator display
  score: number | null;
  scoreRarity: number | null;
  scoreUnique: number | null;
  scoreMagnitude: number | null;
  scoreReason: string | null;
}

/**
 * Fetch the event an /events/[slug] URL names.
 *
 * The slug ends in the first 6 hex chars of the UUID, which is not unique: with ~40k
 * rows dozens of prefixes are shared, and taking any one row served the wrong event
 * (in Oct 2026 the Luna show's page rendered a bike class). So every row with the
 * prefix is read and the full slug picks between them: an exact match, then the same
 * title (a rolling event's date moves, and its slug with it), then the oldest row,
 * which is the one any link made before the collision pointed at.
 */
export async function getEventBySlug(
  slug: string,
  { includeHidden = false } = {}
): Promise<DbEvent | null> {
  if (!process.env.DATABASE_URL) {
    return null;
  }

  const parsed = parseEventSlug(slug);
  if (!parsed) {
    return null;
  }

  const hex = parsed.shortId.toLowerCase();

  // Range-scan the uuid primary key; `id::text LIKE` would force a full
  // table scan on every event page load
  const lower = `${hex}00-0000-0000-0000-000000000000`;
  const upper = `${hex}ff-ffff-ffff-ffff-ffffffffffff`;

  const candidates = await db
    .select()
    .from(events)
    .where(
      // Hidden events 404 here as they do everywhere else. This is the takedown
      // path for a denied poster, so the page must not keep serving its text.
      // Admins still see them, to show one again.
      sql`${events.id} >= ${lower}::uuid AND ${events.id} <= ${upper}::uuid AND (${includeHidden} OR ${events.hidden} IS NOT TRUE)`
    )
    .orderBy(events.createdAt);

  if (candidates.length <= 1) {
    return candidates[0] || null;
  }

  const requested = slug.toLowerCase();
  // Everything before "-YYYY-MM-DD-xxxxxx"
  const requestedTitle = requested.slice(0, -18);
  return (
    candidates.find((e) => generateEventSlug(e.title, e.startDate, e.id) === requested) ??
    candidates.find((e) => cleanTitle(e.title) === requestedTitle) ??
    candidates[0]
  );
}

/**
 * Fetch similar events for a given event ID
 */
export async function getSimilarEvents(eventId: string, limit = 50): Promise<SimilarEvent[]> {
  try {
    // Fetch extra events to allow for recurring event deduplication on client
    const similar = await findSimilarEvents(eventId, {
      limit,
      futureOnly: true,
      orderBy: 'similarity',
    });
    return similar.map((e) => ({
      id: e.id,
      sourceId: e.sourceId,
      source: e.source,
      title: e.title,
      description: e.description,
      aiSummary: e.aiSummary,
      startDate: e.startDate.toISOString(),
      location: e.location,
      organizer: e.organizer,
      price: e.price,
      url: e.url,
      imageUrl: e.imageUrl,
      tags: e.tags,
      timeUnknown: e.timeUnknown || false,
      recurringType: e.recurringType,
      favoriteCount: e.favoriteCount || 0,
      score: e.score,
      similarity: e.similarity,
    }));
  } catch {
    // Silently fail if similarity search fails (e.g., no embedding)
    return [];
  }
}

/**
 * The soonest upcoming date of the same event (sameEventKey) after the one given. Asked of the
 * database, since the similar events leave out any that has no embedding yet. Its dates from today
 * on are cached, so the pages of all its past dates share one query.
 */
export async function getNextDate(
  event: Pick<DbEvent, 'title' | 'location' | 'organizer' | 'startDate'>,
  now = new Date()
): Promise<NextDate | null> {
  const key = sameEventKey(event);
  if (!key) return null;
  const today = getDateStringEastern(now);
  const dates = await unstable_cache(
    async () => {
      // As sameEventKey reads a title. The no-break space isn't in Postgres's \s
      const plainTitle = (title: SQLWrapper | string) =>
        sql`lower(btrim(regexp_replace(${title}, '[\\s\\u00a0]+', ' ', 'g')))`;
      const sameTitle = await db
        .select({
          id: events.id,
          source: events.source,
          title: events.title,
          startDate: events.startDate,
          timeUnknown: events.timeUnknown,
          location: events.location,
          organizer: events.organizer,
          imageUrl: events.imageUrl,
          tags: events.tags,
          score: events.score,
        })
        .from(events)
        .where(
          and(
            liveEvent,
            gte(events.startDate, getDayBoundariesEastern(today).start),
            sql`${plainTitle(events.title)} = ${plainTitle(event.title)}`
          )
        )
        .orderBy(asc(events.startDate));
      return sameTitle
        .filter((row) => sameEventKey(row) === key && isListed(row))
        .map((row) => ({ ...row, startDate: row.startDate.toISOString() }));
    },
    ['event-next-dates', key, today],
    { tags: ['events'], revalidate: 3600 }
  )();
  return (
    dates
      .map((row) => ({ ...row, startDate: new Date(row.startDate) }))
      .find(
        ({ startDate, timeUnknown }) =>
          startDate > event.startDate &&
          // One of today's without a time may still be ahead
          (startDate >= now || timeUnknown)
      ) ?? null
  );
}

/**
 * Serialize a database event for client component props. Every visitor gets these, so an admin's
 * adjustment of the score, with their user id and note, isn't among them (visibleOverride).
 */
export function serializeEvent(event: DbEvent): SerializedEvent {
  return {
    id: event.id,
    sourceId: event.sourceId,
    title: event.title,
    description: event.description,
    aiSummary: event.aiSummary,
    startDate: event.startDate.toISOString(),
    location: event.location,
    organizer: event.organizer,
    price: event.price,
    imageUrl: event.imageUrl,
    url: event.url,
    tags: event.tags,
    source: event.source,
    timeUnknown: event.timeUnknown || false,
    favoriteCount: event.favoriteCount || 0,
    // Score fields
    score: event.score,
    scoreRarity: event.scoreRarity,
    scoreUnique: event.scoreUnique,
    scoreMagnitude: event.scoreMagnitude,
    scoreReason: event.scoreReason,
  };
}
