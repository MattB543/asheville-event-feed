import { unstable_cache } from 'next/cache';
import { db } from '@/lib/db';
import { events, top30Ranks } from '@/lib/db/schema';
import {
  and,
  or,
  eq,
  gte,
  lte,
  asc,
  desc,
  ilike,
  notIlike,
  isNull,
  isNotNull,
  sql,
  type SQL,
  arrayOverlaps,
  between,
  not,
  type InferSelectModel,
} from 'drizzle-orm';
import {
  getStartOfTodayEastern,
  getTodayStringEastern,
  getDayBoundariesEastern,
  parseAsEastern,
} from '@/lib/utils/timezone';
import { matchesDefaultFilter } from '@/lib/config/defaultFilters';
import { extractCity, isAshevilleArea } from '@/lib/utils/geo';
import { isAshevilleZip } from '@/lib/config/zipNames';
import { parsePrice, isFreeEvent } from '@/lib/utils/eventFilterMatch';
import { addDaysToDateString } from '@/lib/utils/dateFilters';
import { campOptIn, liveEvent, notCampEvent } from '@/lib/db/liveEvent';

// Verbose per-request query logging, dev only
const DEBUG_QUERY_LOGS = process.env.NODE_ENV !== 'production';

// Type for events without server-side-only fields: the embedding vector, the AI and verify
// retry bookkeeping columns and admin edit baselines, which only their writers read and which
// nothing in the feed or UI consumes (selecting them would bloat every feed row for no benefit).
export type DbEvent = Omit<
  InferSelectModel<typeof events>,
  | 'embedding'
  | 'aiAttempts'
  | 'aiLastAttemptAt'
  | 'aiNextAttemptAt'
  | 'verifyAttempts'
  | 'verifyNextAttemptAt'
  | 'editedFields'
>;

// Filter parameters accepted by the API
export interface EventFilterParams {
  // Pagination
  cursor?: string; // Format: "startDate_id" (ISO timestamp _ UUID)
  limit?: number; // Default 50, max 100

  // Search
  search?: string;
  keywords?: string[]; // Literal substrings across searchable fields
  keywordMatch?: 'all' | 'any';
  excludeKeywords?: string[];
  organizer?: string; // Literal organizer substring
  venue?: string; // Literal location/venue substring

  // Date filters
  dateFilter?: 'all' | 'today' | 'tomorrow' | 'weekend' | 'custom' | 'dayOfWeek';
  dateStart?: string; // YYYY-MM-DD for custom range
  dateEnd?: string; // YYYY-MM-DD for custom range
  days?: number[]; // Day of week (0=Sun to 6=Sat)

  // Time of day
  times?: ('morning' | 'afternoon' | 'evening')[];
  minStartTime?: string; // HH:MM, inclusive, Eastern time
  maxStartTime?: string; // HH:MM, inclusive, Eastern time
  includeUnknownTimes?: boolean; // Default true for feed; false for strict chat searches

  // Price
  priceFilter?: 'any' | 'free' | 'under20' | 'under100' | 'custom';
  maxPrice?: number;
  strictPrice?: boolean; // Require a known price for chat budget/free requests

  // Tags
  tagsInclude?: string[];
  tagsExclude?: string[];

  // Location
  locations?: string[]; // City names or "asheville" for area
  zips?: string[];

  // User preferences (blocking)
  blockedHosts?: string[];
  blockedKeywords?: string[];
  hiddenFingerprints?: { title: string; organizer: string }[];

  // Settings
  useDefaultFilters?: boolean;
  showDailyEvents?: boolean;
}

export interface EventQueryResult {
  events: DbEvent[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number;
}

export interface EventMetadata {
  availableTags: string[];
  availableLocations: string[];
  availableZips: { zip: string; count: number }[];
}

// Top 30 events organized by category (each array is pre-sorted leaderboard candidates)
export interface Top30EventsByCategory {
  overall: DbEvent[];
  weird: DbEvent[];
  social: DbEvent[];
}

// Helper to parse cursor
function parseCursor(cursor: string): { startDate: Date; id: string } | null {
  const parts = cursor.split('_');
  if (parts.length < 2) return null;

  // ID is always the last part (UUID)
  const id = parts.pop()!;
  // Everything before is the ISO date (which may contain underscores if using different format)
  const dateStr = parts.join('_');

  const startDate = new Date(dateStr);
  if (isNaN(startDate.getTime())) return null;

  return { startDate, id };
}

// Helper to create cursor
function createCursor(event: DbEvent): string {
  return `${event.startDate.toISOString()}_${event.id}`;
}

// Get this weekend's boundaries (Fri-Sun) in Eastern timezone
function getWeekendBoundaries(): { start: Date; end: Date } {
  const todayStr = getTodayStringEastern();
  const [year, month, day] = todayStr.split('-').map(Number);
  const todayDate = new Date(year, month - 1, day);
  const dayOfWeek = todayDate.getDay();

  // Calculate Friday of this week (in Eastern)
  const daysUntilFriday = dayOfWeek === 0 ? -2 : 5 - dayOfWeek;
  const fridayStr = addDaysToDateString(todayStr, daysUntilFriday);
  const sundayStr = addDaysToDateString(fridayStr, 2);

  const { start } = getDayBoundariesEastern(fridayStr);
  const { end } = getDayBoundariesEastern(sundayStr);

  return { start, end };
}

/**
 * WHERE conditions every listed event meets, before any user filter. Camps are listed only
 * while the Summer Camp tag is selected (campOptIn).
 */
export function listedEventConditions(startOfToday: Date, tagsInclude?: string[]): SQL[] {
  return [
    // Future events only
    gte(events.startDate, startOfToday),
    // Exclude online/virtual events
    or(
      isNull(events.location),
      and(notIlike(events.location, '%online%'), notIlike(events.location, '%virtual%'))
    )!,
    liveEvent,
    ...campOptIn(tagsInclude),
  ];
}

/** The unfiltered feed's totalCount, without fetching any rows. */
export async function queryListedEventCount(): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(events)
    .where(and(...listedEventConditions(getStartOfTodayEastern())));
  return row?.count || 0;
}

/** Cached queryListedEventCount, for pages that show only the count (the AI chat's greeting). */
export const getListedEventCount = unstable_cache(queryListedEventCount, ['events-count'], {
  tags: ['events'],
  revalidate: 3600,
});

/**
 * Build filtered events query.
 * Returns paginated results with cursor for infinite scroll.
 */
export async function queryFilteredEvents(params: EventFilterParams): Promise<EventQueryResult> {
  const limit = Math.min(params.limit || 50, 500);
  const startOfToday = getStartOfTodayEastern();

  // Debug logging for filter params (dev only - build the payload lazily so the
  // debug object isn't constructed on every filtered request in production)
  const debugLog =
    DEBUG_QUERY_LOGS && !!(params.dateFilter || params.priceFilter || params.tagsInclude?.length);
  if (debugLog) {
    console.log('[queryFilteredEvents] Filtering with:', {
      dateFilter: params.dateFilter,
      dateStart: params.dateStart,
      dateEnd: params.dateEnd,
      priceFilter: params.priceFilter,
      tagsInclude: params.tagsInclude?.length,
      cursor: params.cursor ? 'yes' : 'no',
    });
  }

  // Build WHERE conditions
  const conditions: SQL[] = listedEventConditions(startOfToday, params.tagsInclude);

  // NOTE: Cursor-based pagination is handled in the iterative fetch loop below,
  // not here, to allow multiple batches with updated cursors.

  // Date filter - use Eastern timezone for all date calculations
  if (params.dateFilter && params.dateFilter !== 'all') {
    const todayStr = getTodayStringEastern(); // "2024-12-19" in Eastern

    switch (params.dateFilter) {
      case 'today': {
        const { start, end } = getDayBoundariesEastern(todayStr);
        conditions.push(gte(events.startDate, start));
        conditions.push(lte(events.startDate, end));
        break;
      }
      case 'tomorrow': {
        const tomorrowStr = addDaysToDateString(todayStr, 1);
        const { start, end } = getDayBoundariesEastern(tomorrowStr);
        conditions.push(gte(events.startDate, start));
        conditions.push(lte(events.startDate, end));
        break;
      }
      case 'weekend': {
        const { start, end } = getWeekendBoundaries();
        conditions.push(gte(events.startDate, start));
        conditions.push(lte(events.startDate, end));
        break;
      }
      case 'custom': {
        if (params.dateStart) {
          // Parse as Eastern timezone to avoid off-by-one errors
          // e.g., "2025-12-29" should be Dec 29 midnight ET, not UTC
          const startDate = parseAsEastern(params.dateStart, '00:00:00');
          conditions.push(gte(events.startDate, startDate));
          if (DEBUG_QUERY_LOGS) {
            console.log(
              '[queryFilteredEvents] Custom date start:',
              startDate.toISOString(),
              '(ET midnight)'
            );
          }
        }
        if (params.dateEnd) {
          // Parse as Eastern timezone, end of day
          const endDate = parseAsEastern(params.dateEnd, '23:59:59');
          conditions.push(lte(events.startDate, endDate));
          if (DEBUG_QUERY_LOGS) {
            console.log(
              '[queryFilteredEvents] Custom date end:',
              endDate.toISOString(),
              '(ET end of day)'
            );
          }
        }
        break;
      }
      case 'dayOfWeek': {
        break;
      }
    }
  }

  // Weekdays can be combined with a custom date range.
  if (params.days && params.days.length > 0) {
    conditions.push(
      or(
        ...params.days.map(
          (day) =>
            sql`EXTRACT(DOW FROM ${events.startDate} AT TIME ZONE 'America/New_York') = ${day}`
        )
      )!
    );
  }

  // Time of day filter
  if (params.times && params.times.length > 0) {
    const timeConditions: SQL[] = [];

    for (const time of params.times) {
      // PostgreSQL: EXTRACT(HOUR FROM timestamp)
      // Morning: 5-11, Afternoon: 12-16, Evening: 17-23 or 0-2
      // Convert to Eastern time first so the hour matches the local event time, not UTC
      switch (time) {
        case 'morning':
          timeConditions.push(
            sql`EXTRACT(HOUR FROM ${events.startDate} AT TIME ZONE 'America/New_York') BETWEEN 5 AND 11`
          );
          break;
        case 'afternoon':
          timeConditions.push(
            sql`EXTRACT(HOUR FROM ${events.startDate} AT TIME ZONE 'America/New_York') BETWEEN 12 AND 16`
          );
          break;
        case 'evening':
          timeConditions.push(
            or(
              sql`EXTRACT(HOUR FROM ${events.startDate} AT TIME ZONE 'America/New_York') >= 17`,
              sql`EXTRACT(HOUR FROM ${events.startDate} AT TIME ZONE 'America/New_York') <= 2`
            )!
          );
          break;
      }
    }

    if (timeConditions.length > 0) {
      conditions.push(
        params.includeUnknownTimes === false
          ? and(sql`${events.timeUnknown} IS NOT TRUE`, or(...timeConditions))!
          : or(sql`${events.timeUnknown} = true`, ...timeConditions)!
      );
    }
  }

  for (const [time, comparison] of [
    [params.minStartTime, '>='],
    [params.maxStartTime, '<='],
  ] as const) {
    if (time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      conditions.push(sql`${events.timeUnknown} IS NOT TRUE`);
      conditions.push(
        sql`(${events.startDate} AT TIME ZONE 'America/New_York')::time ${sql.raw(comparison)} ${time}::time`
      );
    }
  }

  // Tags include (event must have at least one of the included tags)
  if (params.tagsInclude && params.tagsInclude.length > 0) {
    conditions.push(arrayOverlaps(events.tags, params.tagsInclude));
  }

  // Tags exclude (event must not have any excluded tags)
  if (params.tagsExclude && params.tagsExclude.length > 0) {
    conditions.push(not(arrayOverlaps(events.tags, params.tagsExclude)));
  }

  // Daily events filter
  if (params.showDailyEvents === false) {
    conditions.push(or(isNull(events.recurringType), sql`${events.recurringType} != 'daily'`)!);
  }

  // Blocked hosts (organizer contains any blocked string)
  if (params.blockedHosts && params.blockedHosts.length > 0) {
    for (const host of params.blockedHosts) {
      conditions.push(or(isNull(events.organizer), notIlike(events.organizer, `%${host}%`))!);
    }
  }

  // Search (title, description, aiSummary, tags, organizer/venue, location)
  if (params.search && params.search.trim()) {
    const searchTerm = `%${params.search.trim().replace(/[\\%_]/g, '\\$&')}%`;
    conditions.push(
      or(
        ilike(events.title, searchTerm),
        ilike(events.description, searchTerm),
        ilike(events.aiSummary, searchTerm),
        ilike(events.organizer, searchTerm),
        ilike(events.location, searchTerm),
        // Search within tags array (convert to text and search)
        sql`array_to_string(${events.tags}, ' ') ILIKE ${searchTerm}`
      )!
    );
  }

  // Escape LIKE metacharacters: tool keywords are literal text, never SQL wildcards.
  const literalPattern = (text: string): string => `%${text.trim().replace(/[\\%_]/g, '\\$&')}%`;
  const keywordCondition = (keyword: string): SQL => {
    const pattern = literalPattern(keyword);
    return or(
      ilike(events.title, pattern),
      ilike(sql`coalesce(${events.description}, '')`, pattern),
      ilike(sql`coalesce(${events.aiSummary}, '')`, pattern),
      ilike(sql`coalesce(${events.organizer}, '')`, pattern),
      ilike(sql`coalesce(${events.location}, '')`, pattern),
      ilike(sql`coalesce(array_to_string(${events.tags}, ' '), '')`, pattern)
    )!;
  };
  const keywords = params.keywords?.filter((keyword) => keyword.trim());
  if (keywords?.length) {
    conditions.push((params.keywordMatch === 'any' ? or : and)(...keywords.map(keywordCondition))!);
  }
  for (const keyword of params.excludeKeywords ?? []) {
    if (keyword.trim()) conditions.push(not(keywordCondition(keyword)));
  }
  if (params.organizer?.trim()) {
    conditions.push(ilike(events.organizer, literalPattern(params.organizer)));
  }
  if (params.venue?.trim()) {
    conditions.push(ilike(events.location, literalPattern(params.venue)));
  }

  // Define the select fields
  const selectFields = {
    id: events.id,
    sourceId: events.sourceId,
    source: events.source,
    title: events.title,
    description: events.description,
    startDate: events.startDate,
    location: events.location,
    zip: events.zip,
    organizer: events.organizer,
    price: events.price,
    url: events.url,
    imageUrl: events.imageUrl,
    tags: events.tags,
    createdAt: events.createdAt,
    hidden: events.hidden,
    interestedCount: events.interestedCount,
    goingCount: events.goingCount,
    timeUnknown: events.timeUnknown,
    recurringType: events.recurringType,
    recurringEndDate: events.recurringEndDate,
    favoriteCount: events.favoriteCount,
    aiSummary: events.aiSummary,
    updatedAt: events.updatedAt,
    lastSeenAt: events.lastSeenAt,
    score: events.score,
    scoreRarity: events.scoreRarity,
    scoreUnique: events.scoreUnique,
    scoreMagnitude: events.scoreMagnitude,
    scoreReason: events.scoreReason,
    scoreOverride: events.scoreOverride,
    scoreAshevilleWeird: events.scoreAshevilleWeird,
    scoreSocial: events.scoreSocial,
    lastVerifiedAt: events.lastVerifiedAt,
    dedupedAt: events.dedupedAt,
    deadAt: events.deadAt,
    dedupSkip: events.dedupSkip,
  };

  // Client-side filter function - returns true if event passes all filters
  const passesClientFilters = (event: DbEvent): boolean => {
    // Default spam filter
    if (params.useDefaultFilters !== false) {
      const textToCheck = `${event.title} ${event.description || ''} ${event.organizer || ''}`;
      if (matchesDefaultFilter(textToCheck)) {
        return false;
      }
    }

    // Custom blocked keywords
    if (params.blockedKeywords && params.blockedKeywords.length > 0) {
      const titleLower = event.title.toLowerCase();
      if (params.blockedKeywords.some((kw) => titleLower.includes(kw.toLowerCase()))) {
        return false;
      }
    }

    // Hidden fingerprints (title + organizer combo)
    if (params.hiddenFingerprints && params.hiddenFingerprints.length > 0) {
      const eventTitle = event.title.toLowerCase().trim();
      const eventOrganizer = (event.organizer || '').toLowerCase().trim();
      if (
        params.hiddenFingerprints.some(
          (fp) =>
            fp.title.toLowerCase().trim() === eventTitle &&
            fp.organizer.toLowerCase().trim() === eventOrganizer
        )
      ) {
        return false;
      }
    }

    // Price filter (complex logic, easier client-side)
    if (params.priceFilter && params.priceFilter !== 'any') {
      const price = parsePrice(
        params.strictPrice ? event.price?.replace(/\bdonation\b/gi, '') : event.price
      );
      const isFree = isFreeEvent(event.price);

      if (params.strictPrice) {
        const listedPrice = (event.price ?? '').trim().toLowerCase();
        if (!listedPrice || !/\d|\bfree\b/.test(listedPrice)) return false;
        // A donation request is not a confirmed zero-cost admission.
        if (
          params.priceFilter === 'free' &&
          listedPrice.includes('donation') &&
          !listedPrice.includes('free')
        ) {
          return false;
        }
      }

      switch (params.priceFilter) {
        case 'free':
          if (!isFree) return false;
          break;
        case 'under20':
          if (price > 20) return false;
          break;
        case 'under100':
          if (price > 100) return false;
          break;
        case 'custom':
          if (params.maxPrice !== undefined && price > params.maxPrice) {
            return false;
          }
          break;
      }
    }

    // Location filter (complex logic with known venues)
    if (params.locations && params.locations.length > 0) {
      const eventCity = extractCity(event.location);
      const eventZip = event.zip;
      let matchesLocation = false;

      for (const loc of params.locations) {
        if (loc.toLowerCase() === 'asheville') {
          // Asheville area includes known venues + Asheville zips
          if (isAshevilleArea(event.location) || (eventZip && isAshevilleZip(eventZip))) {
            matchesLocation = true;
            break;
          }
        } else if (loc === 'Online') {
          if (eventCity === 'Online') {
            matchesLocation = true;
            break;
          }
        } else {
          // Specific city match
          if (eventCity?.toLowerCase() === loc.toLowerCase()) {
            matchesLocation = true;
            break;
          }
        }
      }

      if (!matchesLocation) return false;
    }

    // Zip filter
    if (params.zips && params.zips.length > 0) {
      if (!event.zip || !params.zips.includes(event.zip)) {
        return false;
      }
    }

    return true;
  };

  // Iterative fetch pattern: keep fetching batches until we have enough results
  // This ensures we always return `limit` results (if they exist) even with restrictive client-side filters
  const MAX_ITERATIONS = 10; // Prevent infinite loops
  const BATCH_SIZE = 150; // Fetch 150 events per iteration
  const allFiltered: DbEvent[] = [];
  let currentCursor = params.cursor;
  let lastBatchEvent: DbEvent | null = null;
  // Why the loop stopped. 'scanCap' means we ran out of iterations with rows still
  // unscanned - the caller must keep paginating or matches beyond the scan vanish.
  let termination: 'exhausted' | 'overflow' | 'scanCap' = 'scanCap';

  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    // Build cursor condition for this batch
    const batchConditions = [...conditions];
    if (currentCursor) {
      const parsed = parseCursor(currentCursor);
      if (parsed) {
        const cursorDateStr = parsed.startDate.toISOString();
        batchConditions.push(
          or(
            sql`${events.startDate} > ${cursorDateStr}`,
            and(sql`${events.startDate} = ${cursorDateStr}`, sql`${events.id} > ${parsed.id}`)
          )!
        );
      }
    }

    // Fetch batch
    const batch = await db
      .select(selectFields)
      .from(events)
      .where(and(...batchConditions))
      .orderBy(asc(events.startDate), asc(events.id))
      .limit(BATCH_SIZE);

    if (batch.length === 0) {
      termination = 'exhausted';
      break;
    }

    // Track last event for next cursor
    lastBatchEvent = batch[batch.length - 1];

    // Apply client-side filters
    const filtered = batch.filter(passesClientFilters);
    allFiltered.push(...filtered);

    if (debugLog) {
      console.log(
        `[queryFilteredEvents] Iteration ${iteration + 1}: batch=${batch.length}, filtered=${filtered.length}, total=${allFiltered.length}, target=${limit}`
      );
    }

    // Check if we have enough results (need limit + 1 to know if there are more)
    if (allFiltered.length > limit) {
      termination = 'overflow';
      break;
    }

    // Update cursor for next iteration
    currentCursor = createCursor(lastBatchEvent);

    // If batch was smaller than BATCH_SIZE, we've exhausted all results
    if (batch.length < BATCH_SIZE) {
      termination = 'exhausted';
      break;
    }
  }

  // Slice to limit
  const resultEvents = allFiltered.slice(0, limit);

  // There are more results if we overflowed this page, or if we stopped at the scan
  // cap with rows still unexamined (in which case matches may lie beyond the scan).
  const hasMore = termination === 'overflow' || termination === 'scanCap';

  // Cursor: after an overflow, resume from the last event we actually returned.
  // At the scan cap, resume from the last row scanned - even when nothing matched -
  // so the caller never gets hasMore:true with a null cursor.
  let nextCursor: string | null = null;
  if (termination === 'overflow' && resultEvents.length > 0) {
    nextCursor = createCursor(resultEvents[resultEvents.length - 1]);
  } else if (termination === 'scanCap' && lastBatchEvent) {
    nextCursor = createCursor(lastBatchEvent);
  }

  if (debugLog) {
    console.log(
      `[queryFilteredEvents] Final: returning ${resultEvents.length} events, hasMore=${hasMore}, termination=${termination}`
    );
  }

  // Total count with the same SQL conditions as the batch query. Client-side-only
  // filters (search, price, locations, blocked hosts/keywords) can't be counted in
  // SQL, so this remains an approximation of the filtered result set.
  const countResult = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(events)
    .where(and(...conditions));

  const totalCount = countResult[0]?.count || 0;

  return {
    events: resultEvents,
    nextCursor,
    hasMore,
    totalCount,
  };
}

/**
 * Get metadata for filter dropdowns.
 * Computed from all future events, cached for reuse.
 */
export async function getEventMetadata(): Promise<EventMetadata> {
  const startOfToday = getStartOfTodayEastern();

  const allEvents = await db
    .select({
      tags: events.tags,
      location: events.location,
      zip: events.zip,
    })
    .from(events)
    .where(
      and(
        gte(events.startDate, startOfToday),
        liveEvent,
        or(
          isNull(events.location),
          and(notIlike(events.location, '%online%'), notIlike(events.location, '%virtual%'))
        )
      )
    );

  const tagCounts = new Map<string, number>();
  const locationCounts = new Map<string, number>();
  const zipCounts = new Map<string, number>();
  let onlineCount = 0;

  const LOCATION_MIN_EVENTS = 8;
  const ZIP_MIN_EVENTS = 8;

  for (const event of allEvents) {
    // Tags
    if (event.tags) {
      for (const tag of event.tags) {
        tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
      }
    }

    // Locations
    const city = extractCity(event.location);
    if (city === 'Online') {
      onlineCount++;
    } else if (city) {
      locationCounts.set(city, (locationCounts.get(city) || 0) + 1);
    }

    // Zips
    if (event.zip) {
      zipCounts.set(event.zip, (zipCounts.get(event.zip) || 0) + 1);
    }
  }

  // Process tags - sorted by frequency
  const availableTags = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([tag]) => tag);

  // Process locations - filtered and sorted with Asheville first
  const availableLocations = Array.from(locationCounts.entries())
    .filter(([city, count]) => city === 'Asheville' || count >= LOCATION_MIN_EVENTS)
    .map(([city]) => city)
    .sort((a, b) => {
      if (a === 'Asheville') return -1;
      if (b === 'Asheville') return 1;
      return a.localeCompare(b);
    });

  if (onlineCount >= LOCATION_MIN_EVENTS) {
    availableLocations.push('Online');
  }

  // Process zips - filtered and sorted by count
  const availableZips = Array.from(zipCounts.entries())
    .filter(([, count]) => count >= ZIP_MIN_EVENTS)
    .sort((a, b) => b[1] - a[1])
    .map(([zip, count]) => ({ zip, count }));

  return { availableTags, availableLocations, availableZips };
}

export type Top30Category = keyof Top30EventsByCategory;

/** Deepest pool a single Top 30 category query will return. */
export const TOP30_MAX_CANDIDATES = 200;

const TOP30_SELECT_FIELDS = {
  id: events.id,
  sourceId: events.sourceId,
  source: events.source,
  title: events.title,
  description: events.description,
  startDate: events.startDate,
  location: events.location,
  zip: events.zip,
  organizer: events.organizer,
  price: events.price,
  url: events.url,
  imageUrl: events.imageUrl,
  tags: events.tags,
  createdAt: events.createdAt,
  hidden: events.hidden,
  interestedCount: events.interestedCount,
  goingCount: events.goingCount,
  timeUnknown: events.timeUnknown,
  recurringType: events.recurringType,
  recurringEndDate: events.recurringEndDate,
  favoriteCount: events.favoriteCount,
  aiSummary: events.aiSummary,
  updatedAt: events.updatedAt,
  lastSeenAt: events.lastSeenAt,
  lastVerifiedAt: events.lastVerifiedAt,
  score: events.score,
  scoreRarity: events.scoreRarity,
  scoreUnique: events.scoreUnique,
  scoreMagnitude: events.scoreMagnitude,
  scoreReason: events.scoreReason,
  scoreOverride: events.scoreOverride,
  scoreAshevilleWeird: events.scoreAshevilleWeird,
  scoreSocial: events.scoreSocial,
  dedupedAt: events.dedupedAt,
  deadAt: events.deadAt,
  dedupSkip: events.dedupSkip,
};

// Scored, live, in-person events in the next 30 days
export function buildTop30BaseWhere() {
  const startOfToday = getStartOfTodayEastern();
  const todayStr = getTodayStringEastern();
  const thirtyDaysLaterStr = addDaysToDateString(todayStr, 30);
  const thirtyDaysLater = parseAsEastern(thirtyDaysLaterStr, '23:59:59');

  return and(
    // Next 30 days
    gte(events.startDate, startOfToday),
    lte(events.startDate, thirtyDaysLater),
    // Must have a score
    isNotNull(events.score),
    liveEvent,
    // Exclude online/virtual events
    or(
      isNull(events.location),
      and(notIlike(events.location, '%online%'), notIlike(events.location, '%virtual%'))
    ),
    // Exclude LaZoom events (repetitive tourist-oriented tours)
    notIlike(events.title, '%LaZoom%'),
    // Camps never rank: they score like other events, and the query has no minimum
    notCampEvent
  );
}

/** The lists the daily head-to-head pass orders (lib/top30/headToHead.ts). */
export type RankedTop30Category = Exclude<Top30Category, 'overall'>;

/** The 1-10 score each of those lists is about. */
export const TOP30_CATEGORY_SCORE = {
  weird: events.scoreAshevilleWeird, // "Asheville weird"
  social: events.scoreSocial, // "Meet people"
};

/**
 * Events for one Top 30 category, best first. Overall is by score. Weird and
 * social list the events the daily head-to-head pass ranked, in its order, then
 * everything else by that list's score (ties by overall score): the whole order
 * until the pass has run, and where a newly scored event waits for the next one.
 * The ordering ends in the id so it is deterministic: a 50-row and a 200-row
 * query must agree on their common prefix.
 * Callers may ask for far more than 30: the client collapses duplicate
 * multi-day listings and then applies the user's filters, backfilling from
 * deeper in this list to keep 30 cards on screen without renumbering them.
 */
export async function queryTop30CategoryEvents(
  category: Top30Category,
  limit = 30,
  dates?: { start: Date; end: Date } // Only the events that start between these
): Promise<DbEvent[]> {
  const categoryLimit = Math.min(Math.max(limit, 1), TOP30_MAX_CANDIDATES);
  const baseWhere = and(
    buildTop30BaseWhere(),
    dates && between(events.startDate, dates.start, dates.end)
  );

  if (category === 'overall') {
    return db
      .select(TOP30_SELECT_FIELDS)
      .from(events)
      .where(baseWhere)
      .orderBy(desc(events.score), asc(events.startDate), asc(events.id))
      .limit(categoryLimit);
  }

  const categoryScore = TOP30_CATEGORY_SCORE[category];
  return (
    db
      .select(TOP30_SELECT_FIELDS)
      .from(events)
      // A rank counts only for the title it was given to: a renamed row is a different event
      .leftJoin(
        top30Ranks,
        and(
          eq(top30Ranks.eventId, events.id),
          eq(top30Ranks.category, category),
          eq(top30Ranks.title, events.title)
        )
      )
      .where(and(baseWhere, isNotNull(categoryScore)))
      .orderBy(
        asc(top30Ranks.rank), // Postgres sorts NULLs (unranked) last
        desc(categoryScore),
        desc(events.score),
        asc(events.startDate),
        asc(events.id)
      )
      .limit(categoryLimit)
  );
}

/**
 * Get top events for the "Top 30" tab across all categories.
 * Returns separate pre-sorted arrays for each category (overall, weird, social).
 * Callers may request more than 30 candidates if they need to collapse duplicate
 * multi-day listings before trimming back to 30 visible cards.
 */
export async function queryTop30Events(limitPerCategory = 30): Promise<Top30EventsByCategory> {
  console.log(
    `[queryTop30Events] Fetching top events for all categories (limit=${limitPerCategory})...`
  );

  const [overall, weird, social] = await Promise.all([
    queryTop30CategoryEvents('overall', limitPerCategory),
    queryTop30CategoryEvents('weird', limitPerCategory),
    queryTop30CategoryEvents('social', limitPerCategory),
  ]);

  console.log(
    `[queryTop30Events] Fetched ${overall.length} overall, ${weird.length} weird, ${social.length} social`
  );

  return { overall, weird, social };
}
