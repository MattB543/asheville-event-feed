import { cache } from 'react';
import { unstable_cache } from 'next/cache';
import { db } from '@/lib/db';
import { events } from '@/lib/db/schema';
import {
  and,
  asc,
  desc,
  getTableColumns,
  gte,
  isNotNull,
  ne,
  sql,
  type InferSelectModel,
  type SQLWrapper,
} from 'drizzle-orm';
import { liveEvent, notCampEvent } from '@/lib/db/liveEvent';
import { embeddingOf, similarityTo } from '@/lib/db/similaritySearch';
import {
  isListed,
  NO_NAME,
  sameEventKey,
  type NextDate,
  type SimilarCandidate,
} from '@/lib/events/discoverPicks';
import { cleanTitle, generateEventSlug, parseEventSlug } from '@/lib/utils/slugify';
import { getDateStringEastern, getDayBoundariesEastern } from '@/lib/utils/timezone';

export type DbEvent = Omit<InferSelectModel<typeof events>, 'embedding'>;

/** A card under "Similar Events" */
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
  /** Other dates of it are as similar; this is the soonest */
  isRecurring: boolean;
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

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 19 KB as text, and the page doesn't read it
const { embedding: _embedding, ...eventColumns } = getTableColumns(events);

/**
 * Every row whose id starts with these 6 hex digits, oldest first. Read once per request, since a
 * page and its metadata both ask for the event. It has to be async: a Drizzle query runs again each
 * time it is awaited, so `cache` would share the query and not its rows.
 */
const eventsWithPrefix = cache(async (hex: string, includeHidden: boolean): Promise<DbEvent[]> => {
  // Range-scan the uuid primary key; `id::text LIKE` would force a full
  // table scan on every event page load
  const lower = `${hex}00-0000-0000-0000-000000000000`;
  const upper = `${hex}ff-ffff-ffff-ffff-ffffffffffff`;
  return db
    .select(eventColumns)
    .from(events)
    .where(
      // Hidden events 404 here as they do everywhere else. This is the takedown
      // path for a denied poster, so the page must not keep serving its text.
      // Admins still see them, to show one again.
      sql`${events.id} >= ${lower}::uuid AND ${events.id} <= ${upper}::uuid AND (${includeHidden} OR ${events.hidden} IS NOT TRUE)`
    )
    .orderBy(events.createdAt);
});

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

  const candidates = await eventsWithPrefix(parsed.shortId.toLowerCase(), includeHidden);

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

/** Text as sameEventKey compares it. The no-break space isn't in Postgres's \s */
const plainText = (text: SQLWrapper | string) =>
  sql`lower(btrim(regexp_replace(${text}, '[\\s\\u00a0]+', ' ', 'g')))`;

/** How many cards "Similar Events" has, and how many of the closest events they come from */
const CARDS = 20;
const CARD_CANDIDATES = 50;
/** More for the suggestions: a weekly event's own dates can fill the first 50 */
const SUGGESTION_CANDIDATES = 100;

/**
 * The upcoming events most like this one: the cards the page lists and, for an event that isn't
 * coming up, the candidates for its suggestions (pickDiscoverEvents).
 *
 * Most of the closest events are further dates of one already found, and event pages are nearly
 * all of what the database sends out. So it merges the dates itself, and sends each event's text
 * only when it has a card.
 */
export async function getSimilarEvents(
  eventId: string,
  { withSuggestions = false } = {}
): Promise<{ cards: SimilarEvent[]; suggestions: SimilarCandidate[] }> {
  const similarity = similarityTo(embeddingOf(eventId)).as('similarity');
  const nearest = db
    .select({
      id: events.id,
      title: events.title,
      description: events.description,
      startDate: events.startDate,
      location: events.location,
      organizer: events.organizer,
      notCamp: notCampEvent.as('not_camp'),
      similarity,
    })
    .from(events)
    .where(
      and(
        ne(events.id, eventId),
        isNotNull(events.embedding),
        // A hidden event 404s and a deduped copy is usually the closest match of all
        liveEvent,
        gte(events.startDate, new Date())
      )
    )
    .orderBy(desc(similarity), asc(events.startDate))
    .limit(withSuggestions ? SUGGESTION_CANDIDATES : CARD_CANDIDATES);

  // A card is the soonest date of one title and description. A suggestion is the soonest at one
  // place, as similar as its closest date; sameEventKey merges the ones that are spelled
  // differently. Like it, this keeps apart events with no organizer named.
  const merged = sql`(
    WITH ranked AS (
      SELECT
        *,
        row_number() OVER (ORDER BY similarity DESC, start_date) AS rank,
        CASE WHEN ${plainText(sql`coalesce(organizer, '')`)} ~ ${NO_NAME.source} THEN id END AS unnamed
      FROM (${nearest}) AS nearest
      WHERE similarity > 0.5
    ),
    cards AS (
      SELECT DISTINCT ON (title, coalesce(description, ''))
        id,
        rank,
        count(*) OVER (PARTITION BY title, coalesce(description, '')) > 1 AS is_recurring
      FROM ranked
      WHERE rank <= ${CARD_CANDIDATES}
      ORDER BY title, coalesce(description, ''), start_date, rank
    ),
    first_cards AS (SELECT id, rank, is_recurring FROM cards ORDER BY rank LIMIT ${CARDS}),
    suggestions AS (
      SELECT DISTINCT ON (title, location, organizer, unnamed)
        id,
        rank,
        max(similarity) OVER (PARTITION BY title, location, organizer, unnamed) AS series_similarity
      FROM ranked
      WHERE ${withSuggestions} AND not_camp
      ORDER BY title, location, organizer, unnamed, start_date, rank
    )
    SELECT * FROM first_cards FULL JOIN suggestions USING (id, rank)
  )`;
  // Null for an event that is only a suggestion. Of these it reads just the tags, to leave out
  // camps, which not_camp has done
  const onCard = <T>(column: SQLWrapper) =>
    sql<T>`CASE WHEN is_recurring IS NOT NULL THEN ${column} END`;

  try {
    const rows = await db
      .select({
        id: events.id,
        sourceId: onCard<string>(events.sourceId),
        source: events.source,
        title: events.title,
        description: onCard<string | null>(events.description),
        aiSummary: onCard<string | null>(events.aiSummary),
        startDate: events.startDate,
        location: events.location,
        organizer: events.organizer,
        price: onCard<string | null>(events.price),
        url: onCard<string>(events.url),
        imageUrl: events.imageUrl,
        tags: onCard<string[] | null>(events.tags).mapWith(events.tags),
        timeUnknown: events.timeUnknown,
        recurringType: onCard<string | null>(events.recurringType),
        favoriteCount: events.favoriteCount,
        score: events.score,
        isRecurring: sql<boolean | null>`is_recurring`,
        seriesSimilarity: sql<number | null>`series_similarity`,
      })
      .from(events)
      .innerJoin(sql`${merged} AS merged`, sql`merged.id = ${events.id}`)
      .orderBy(sql`rank`);

    const cards: SimilarEvent[] = [];
    const suggestions: SimilarCandidate[] = [];
    for (const { score, seriesSimilarity, isRecurring, ...row } of rows) {
      const event = { ...row, startDate: row.startDate.toISOString() };
      if (isRecurring !== null) {
        cards.push({
          ...event,
          timeUnknown: row.timeUnknown || false,
          favoriteCount: row.favoriteCount || 0,
          isRecurring,
        });
      }
      if (seriesSimilarity !== null) {
        suggestions.push({ ...event, score, similarity: seriesSimilarity });
      }
    }
    return { cards, suggestions };
  } catch (error) {
    // The page can do without them
    console.error('[SimilarEvents] Could not load similar events:', error);
    return { cards: [], suggestions: [] };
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
            sql`${plainText(events.title)} = ${plainText(event.title)}`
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
