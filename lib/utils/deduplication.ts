/**
 * Event deduplication utility.
 *
 * Duplicates are identified when ANY of:
 * A) Same organizer + Same start time + Share at least 2 significant words in title
 * B) Exact same title + Same start time + Descriptions share 10+ significant words
 *    (catches same event posted by different sources with different organizer names)
 * C) Same start time + Titles share N+ consecutive significant words in the same order
 *    (N depends on title length: 2 for short, 3 for medium, 4 for long titles). At two venues
 *    they must share more than the occasion: every bar has a "New Year's Eve" at 8
 * D) Same venue (from location/organizer) + Same date + Share 2+ significant title words
 *    (catches cross-source duplicates where organizer differs but venue is same)
 * E) Known venue + Same date + Any title word overlap
 *    (catches venue-specific events across sources with different naming)
 *
 * D and E don't look at the hour, so `isSeparateShowing` first rules out two shows on one day.
 *
 * When duplicates are found:
 * 1. Keep a listing over a community poster, one with a start time over one without, and the
 *    venue's own over anyone's copy
 * 2. Then the one with a known price, the longer description, the newer (see `chooseEventToKeep`)
 * 3. Merge the removed events' data into the kept one (see `mergeFields`)
 *
 * Step 3 matters as much as the choice of winner. Sources describe the same
 * event with different gaps: Mountain Xpress lists a Grey Eagle show with no
 * poster while the venue's own listing has one, and whichever row wins
 * is unrelated to which row has the image. Before this merge existed only
 * the description survived, so a winner with no image kept none even though a
 * sibling row we were about to discard had one.
 */

import { getVenueForEvent, isKnownVenue } from './venues';
import { hasRealEventImage } from './eventImages';
import { getDateStringEastern } from '@/lib/utils/timezone';

export interface EventForDedup {
  id: string;
  title: string;
  organizer: string | null;
  location?: string | null;
  startDate: Date;
  timeUnknown?: boolean | null;
  price: string | null;
  description: string | null;
  createdAt: Date | null;
  source: string | null;
  zip?: string | null;
  imageUrl?: string | null;
  interestedCount?: number | null;
  goingCount?: number | null;
}

interface PreparedEventForDedup extends EventForDedup {
  index: number;
  dateKey: string;
  timeKey: string;
  normOrganizer: string;
  normTitle: string;
  titleWordsOrdered: string[];
  titleWordSet: Set<string>;
  venueKey: string | null;
  knownVenue: boolean;
  descriptionWordSet?: Set<string>;
}

const EMPTY_WORD_SET = new Set<string>();

// Words to ignore when comparing titles (common words)
const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'but',
  'in',
  'on',
  'at',
  'to',
  'for',
  'of',
  'with',
  'by',
  'from',
  'as',
  'is',
  'was',
  'are',
  'were',
  'been',
  'be',
  'have',
  'has',
  'had',
  'do',
  'does',
  'did',
  'will',
  'would',
  'could',
  'should',
  'may',
  'might',
  'must',
  'shall',
  'can',
  'need',
  'dare',
  'ought',
  'used',
  'it',
  'its',
  "it's",
  'this',
  'that',
  'these',
  'those',
  'i',
  'you',
  'he',
  'she',
  'we',
  'they',
  'what',
  'which',
  'who',
  'whom',
  'when',
  'where',
  'why',
  'how',
  'all',
  'each',
  'every',
  'both',
  'few',
  'more',
  'most',
  'other',
  'some',
  'such',
  'no',
  'nor',
  'not',
  'only',
  'own',
  'same',
  'so',
  'than',
  'too',
  'very',
  'just',
  'also',
  'now',
  'here',
  'there',
  'then',
  'once',
  '-',
  '&',
  '+',
  '@',
  // Common event-related words that don't distinguish events
  'event',
  'events',
  'night',
  'live',
  'show',
  'presents',
  'featuring',
  'asheville',
  'avl',
  'wnc',
]);

// Words that say what kind of night it is, not whose: they can't match two venues' events
const OCCASION_WORDS = new Set(
  'new year years eve nye christmas holiday day halloween thanksgiving valentine valentines patrick patricks party celebration bash dinner meal brunch open mic trivia karaoke music spring summer winter fall break camp monday tuesday wednesday thursday friday saturday sunday'.split(
    ' '
  )
);

/**
 * Extract significant words from a title.
 * Splits hyphenated words (e.g., "midget-wrestling" -> ["midget", "wrestling"])
 * to improve matching across different title formats.
 */
function extractWords(title: string): Set<string> {
  const words = title
    .toLowerCase()
    .replace(/[^\w\s-]/g, ' ') // Remove punctuation except hyphens
    .split(/\s+/)
    .map((word) => word.replace(/^-+|-+$/g, '')) // Strip leading/trailing hyphens
    .flatMap((word) => word.split(/-+/)) // Split hyphenated words
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));

  return new Set(words);
}

/**
 * Count how many significant words two titles share
 */
function countSharedTitleWordsFromSets(words1: Set<string>, words2: Set<string>): number {
  if (words1.size === 0 || words2.size === 0) return 0;

  const [small, large] = words1.size <= words2.size ? [words1, words2] : [words2, words1];
  let count = 0;
  for (const word of small) {
    if (large.has(word)) count++;
  }
  return count;
}

/**
 * Count the significant words two raw titles share, using the same
 * normalization and stop-word list the dedup methods use.
 */
export function countSharedTitleWords(title1: string, title2: string): number {
  return countSharedTitleWordsFromSets(extractWords(title1), extractWords(title2));
}

/**
 * Extract significant words from a title as an ordered array (preserving order).
 * Splits hyphenated words (e.g., "midget-wrestling" -> ["midget", "wrestling"])
 * to improve matching across different title formats.
 */
function extractWordsOrdered(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^\w\s-]/g, ' ')
    .split(/\s+/)
    .map((word) => word.replace(/^-+|-+$/g, '')) // Strip leading/trailing hyphens
    .flatMap((word) => word.split(/-+/)) // Split hyphenated words
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));
}

/**
 * Get the minimum consecutive words required based on title lengths.
 * Shorter titles require fewer consecutive words.
 */
function getMinConsecutiveWordsFromLengths(len1: number, len2: number): number {
  const minLength = Math.min(len1, len2);

  if (minLength <= 2) return 2; // Short titles: require 2 consecutive
  if (minLength <= 4) return 3; // Medium titles: require 3 consecutive
  return 4; // Long titles: require 4 consecutive
}

/**
 * Check if two titles share at least N consecutive significant words in the same order.
 * Uses longest common subsequence approach to find shared word sequences.
 */
function titlesShareOrderedWordsPrepared(
  words1: string[],
  words2: string[],
  minWords?: number
): boolean {
  const required = minWords ?? getMinConsecutiveWordsFromLengths(words1.length, words2.length);

  if (words1.length < required || words2.length < required) {
    return false;
  }

  // Find longest common subsequence of consecutive words
  let maxConsecutive = 0;

  for (let i = 0; i < words1.length; i++) {
    for (let j = 0; j < words2.length; j++) {
      if (words1[i] === words2[j]) {
        // Count consecutive matches starting from this position
        let consecutive = 1;
        let k = 1;
        while (i + k < words1.length && j + k < words2.length && words1[i + k] === words2[j + k]) {
          consecutive++;
          k++;
        }
        maxConsecutive = Math.max(maxConsecutive, consecutive);
      }
    }
  }

  return maxConsecutive >= required;
}

/**
 * Normalize title for exact comparison (case-insensitive, trimmed)
 */
function normalizeTitle(title: string): string {
  return title.toLowerCase().trim();
}

/**
 * Count how many significant words two descriptions share
 */
function getDescriptionWordSet(event: PreparedEventForDedup): Set<string> {
  if (event.descriptionWordSet) return event.descriptionWordSet;
  if (!event.description) {
    event.descriptionWordSet = EMPTY_WORD_SET;
    return EMPTY_WORD_SET;
  }
  event.descriptionWordSet = extractWords(event.description);
  return event.descriptionWordSet;
}

function countSharedDescriptionWordsPrepared(
  event1: PreparedEventForDedup,
  event2: PreparedEventForDedup
): number {
  const words1 = getDescriptionWordSet(event1);
  const words2 = getDescriptionWordSet(event2);
  if (words1.size === 0 || words2.size === 0) return 0;

  const [small, large] = words1.size <= words2.size ? [words1, words2] : [words2, words1];
  let count = 0;
  for (const word of small) {
    if (large.has(word)) count++;
  }
  return count;
}

// Words that don't tell one library location from another.
const LOCATION_FILLER_WORDS = new Set([
  'the',
  'of',
  'at',
  'and',
  'library',
  'libraries',
  'public',
  'branch',
  'county',
]);
const LOCATION_DIRECTIONS: Record<string, string> = {
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
};

/** Lowercase words, punctuation/state/zip dropped: "NC 28801" == "NC, 28801", "South" == "S". */
function normalizeLocationWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && w !== 'nc' && w !== 'usa' && !/^\d{5}$/.test(w))
    .map((w) => LOCATION_DIRECTIONS[w] ?? w);
}

function isSubsetOf(small: Set<string>, large: Set<string>): boolean {
  for (const w of small) if (!large.has(w)) return false;
  return true;
}

/**
 * Whether two location strings name the same place. Same normalized text, or
 * the same venue name (text before the first comma, filler words dropped, one
 * name's words contained in the other's: "Leicester Public Library" ~
 * "Leicester Library") plus, when both give one, the same street number and
 * name. The street check keeps the Oakley library apart from Murphy-Oakley
 * Community Center, which shares its 749 Fairview Rd building.
 */
function isSameLocation(loc1: string, loc2: string): boolean {
  const full1 = normalizeLocationWords(loc1).join(' ');
  const full2 = normalizeLocationWords(loc2).join(' ');
  if (full1 && full1 === full2) return true;

  const venueWords = (loc: string) =>
    new Set(normalizeLocationWords(loc.split(',')[0]).filter((w) => !LOCATION_FILLER_WORDS.has(w)));
  const venue1 = venueWords(loc1);
  const venue2 = venueWords(loc2);
  if (venue1.size === 0 || venue2.size === 0) return false;
  const venuesNest = isSubsetOf(venue1, venue2) || isSubsetOf(venue2, venue1);

  const street = (full: string) => full.match(/\b(\d+ (?:[nsew] )?[a-z]+)/)?.[1];
  const street1 = street(full1);
  const street2 = street(full2);
  if (street1 && street2) return street1 === street2 && venuesNest;
  // Without both street addresses, only an identical venue name counts.
  return venue1.size === venue2.size && isSubsetOf(venue1, venue2);
}

// Sources where one organizer runs same-named events at several places at the same hour.
const MULTI_SITE_SOURCES = new Set(['LIBRARY', 'BOUNTIFUL_CITIES']);

/**
 * Rows from a multi-site source only merge with a row that is clearly at the
 * same place. Every library branch runs "Toddler Story Time" at 10:30 under one
 * system organizer (and Bountiful Cities runs "Garden Workdays" at several
 * school gardens), and methods A, C and E would otherwise collapse them into
 * each other (or into other sources' toddler programs). An unknown location
 * never counts as a match.
 */
function isMultiSiteLocationConflict(event1: EventForDedup, event2: EventForDedup): boolean {
  if (!MULTI_SITE_SOURCES.has(event1.source ?? '') && !MULTI_SITE_SOURCES.has(event2.source ?? ''))
    return false;
  const loc1 = event1.location?.trim();
  const loc2 = event2.location?.trim();
  if (!loc1 || !loc2) return true;
  return !isSameLocation(loc1, loc2);
}

/** 63 and "lexington" from "VOWL, 63 1/2 N Lexington Ave, Asheville, NC"; the 9 in "Capella on 9" isn't one */
export function streetAddress(location: string | null | undefined): {
  number?: string;
  name?: string;
} {
  const [, number, name] =
    location
      ?.toLowerCase()
      .match(
        /(?:^|,)\s*(\d+)[a-z]? (?:\d\/\d )?(?:(?:[nsew]|north|south|east|west)\.? )?(\d*[a-z]{2,})/
      ) ?? [];
  return { number, name };
}

/**
 * Title words two rows share, leaving out the words of both locations: "Jazz at RAD Brewing"
 * shares nothing with "Trivia at RAD Brewing", nor "Black Mountain Yoga" with "Black Mountain Jazz"
 */
function countTellingWords(event1: ShowingForDedup, event2: ShowingForDedup): number {
  const venueWords = extractWords(`${event1.location ?? ''} ${event2.location ?? ''}`);
  const words2 = extractWords(event2.title);
  return [...extractWords(event1.title)].filter((w) => words2.has(w) && !venueWords.has(w)).length;
}

/** What `isSeparateShowing` reads of a row */
export type ShowingForDedup = Pick<
  EventForDedup,
  'title' | 'source' | 'location' | 'startDate' | 'timeUnknown'
>;

/** Which of the day's showings a title names, if it does */
function showingLabel(title: string): string | undefined {
  return title.match(/\b(early|late|matinee|matinée)\b/i)?.[0].toLowerCase();
}

/** Some sources store a placeholder hour when they have only a date, and others just midnight */
export function hasNoTime(event: Pick<EventForDedup, 'startDate' | 'timeUnknown'>): boolean {
  return event.timeUnknown || getTimeKey(event.startDate).endsWith('T00:00');
}

/**
 * Whether two rows' start times say they are different shows, not two listings of one: a matinee
 * and an evening performance, an early and a late set, a workshop and the show after it. Only a
 * gap of over an hour counts (sources mix up doors and showtime), and only between two known
 * times. A wrong time is common enough that two sources still match on two title words, but one
 * source doesn't list a single show at two times.
 */
export function isSeparateShowing(event1: ShowingForDedup, event2: ShowingForDedup): boolean {
  const apart = Math.abs(event1.startDate.getTime() - event2.startDate.getTime());
  if (apart <= 60 * 60 * 1000) return false;
  if (hasNoTime(event1) || hasNoTime(event2)) return false;
  if (event1.source === event2.source) return true;
  if (showingLabel(event1.title) !== showingLabel(event2.title)) return true;
  return (
    normalizeTitle(event1.title) !== normalizeTitle(event2.title) &&
    countTellingWords(event1, event2) < 2
  );
}

/**
 * A venue's own calendar lists each event once, so two of these rows are the same event only when
 * the venue, title and time are (an act can play an early and a late set). Otherwise every venue's
 * New Year's Eve party becomes one, and the Art Museum's talk and yoga class merge over the word
 * "art". Another source's row can't match one on a different street (an unknown street decides
 * nothing, since many sources give only a name), nor on the venue's own name alone.
 */
function isVenueCalendarConflict(
  event1: PreparedEventForDedup,
  event2: PreparedEventForDedup
): boolean {
  const own1 = event1.source === 'VENUE_CALENDAR';
  const own2 = event2.source === 'VENUE_CALENDAR';
  if (own1 && own2) {
    return (
      event1.normOrganizer !== event2.normOrganizer ||
      event1.normTitle !== event2.normTitle ||
      event1.timeKey !== event2.timeKey
    );
  }
  if (!own1 && !own2) return false;
  if (event1.normTitle !== event2.normTitle && countTellingWords(event1, event2) === 0) return true;
  const street1 = streetAddress(event1.location).name;
  const street2 = streetAddress(event2.location).name;
  return Boolean(street1 && street2 && street1 !== street2);
}

/**
 * One source doesn't list a single event at two addresses either: an organizer's bike rides and
 * scavenger hunts start at the same hour in different towns. Only for one source, because two
 * often have a venue's old and new address.
 */
function isElsewhere(event1: PreparedEventForDedup, event2: PreparedEventForDedup): boolean {
  if (event1.source !== event2.source || event1.normTitle === event2.normTitle) return false;
  if (event1.venueKey && event1.venueKey === event2.venueKey) return false;
  const at1 = streetAddress(event1.location);
  const at2 = streetAddress(event2.location);
  return Boolean(at1.name && at2.name && (at1.name !== at2.name || at1.number !== at2.number));
}

/** Two rows that are never the same event, whatever the methods below make of their titles. */
function isConflict(event1: PreparedEventForDedup, event2: PreparedEventForDedup): boolean {
  return (
    isMultiSiteLocationConflict(event1, event2) ||
    isVenueCalendarConflict(event1, event2) ||
    isElsewhere(event1, event2) ||
    isSeparateShowing(event1, event2)
  );
}

/**
 * Normalize organizer name for comparison
 */
function normalizeOrganizer(organizer: string | null): string {
  if (!organizer) return '';
  return organizer
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Check if event has a known price
 */
function hasKnownPrice(price: string | null): boolean {
  return price !== null && price !== 'Unknown';
}

// Sources that read one venue's (or theater group's) own site
const OWN_SITE_SOURCES = new Set(
  'VENUE_CALENDAR ASHEVILLE_MUSIC_HALL BMC_MUSEUM GREY_EAGLE HARRAHS KING_STREET LITTLE_ANIMALS MISFIT_IMPROV NC_STAGE ORANGE_PEEL PISGAH_BREWING STATIC_AGE STORY_PARLOR THEATER_ALLIANCE UDHARMA'.split(
    ' '
  )
);

/**
 * Choose which event to keep between two duplicates.
 * Returns the event to KEEP.
 */
function chooseEventToKeep(event1: EventForDedup, event2: EventForDedup): EventForDedup {
  // 0. A community poster never beats a scraped/official listing. Poster rows
  //    are newer by construction, so without this they'd win rule 3 and take
  //    the official row's ticket URL and engagement counts down with them.
  const e1IsPoster = event1.source === 'POSTER';
  const e2IsPoster = event2.source === 'POSTER';
  if (e1IsPoster !== e2IsPoster) return e1IsPoster ? event2 : event1;

  //    The start time isn't merged, so a row without one would lose it.
  const e1NoTime = hasNoTime(event1);
  const e2NoTime = hasNoTime(event2);
  if (e1NoTime !== e2NoTime) return e1NoTime ? event2 : event1;

  //    The venue's own site beats anyone's copy: copies have had the wrong hour, and one that
  //    replaced the matinee would take the evening show too on the next run, being a second
  //    source for it. mergeFields still takes their price and photo.
  const e1IsVenue = OWN_SITE_SOURCES.has(event1.source ?? '');
  const e2IsVenue = OWN_SITE_SOURCES.has(event2.source ?? '');
  if (e1IsVenue !== e2IsVenue) return e1IsVenue ? event1 : event2;

  const e1HasPrice = hasKnownPrice(event1.price);
  const e2HasPrice = hasKnownPrice(event2.price);

  // 1. Prefer the one with a price
  if (e1HasPrice && !e2HasPrice) return event1;
  if (e2HasPrice && !e1HasPrice) return event2;

  // 2. Prefer longer description
  const desc1Len = event1.description?.length || 0;
  const desc2Len = event2.description?.length || 0;

  if (desc1Len > desc2Len) return event1;
  if (desc2Len > desc1Len) return event2;

  // 3. Prefer newer (more recent createdAt)
  const date1 = event1.createdAt?.getTime() || 0;
  const date2 = event2.createdAt?.getTime() || 0;
  return date1 >= date2 ? event1 : event2;
}

/**
 * Columns the merge can write back onto the kept event. Only the fields that
 * actually differ are present, so an empty result means there is nothing to do.
 */
export interface MergedFields {
  description?: string;
  price?: string;
  imageUrl?: string;
  location?: string;
  organizer?: string;
  zip?: string;
  interestedCount?: number;
  goingCount?: number;
}

export interface DuplicateGroup {
  keep: EventForDedup;
  remove: EventForDedup[];
  method: string; // Which method detected this duplicate (for debugging)
  fieldUpdates?: MergedFields; // Data salvaged from removed events, see mergeFields
}

/** A price string that carries no actual price. */
function isMissingPrice(price: string | null | undefined): boolean {
  return !price || price === 'Unknown';
}

function isBlank(value: string | null | undefined): boolean {
  return !value || value.trim().length === 0;
}

/**
 * Salvage data from the events about to be removed onto the one being kept.
 *
 * Two rules, by field type:
 * - Descriptions take the longest of the group, matching the long-standing
 *   behaviour - a fuller description is strictly better.
 * - Everything else only fills a gap. A kept event that already has a price,
 *   image or venue keeps its own; we never overwrite one source's data with
 *   another's, because the winner is the row we judged most trustworthy.
 *
 * Engagement counts take the maximum: they are display-only social proof for
 * one real-world event, and the row that happens to win dedup is usually not
 * the Facebook listing that has them.
 *
 * Losers are visited in a fixed order (by id) so the same duplicate group
 * always merges to the same result regardless of query row order.
 */
export function mergeFields(
  keep: EventForDedup,
  remove: EventForDedup[]
): MergedFields | undefined {
  const updates: MergedFields = {};
  const losers = [...remove].sort((a, b) => a.id.localeCompare(b.id));

  // Longest description in the group wins (spaces and line breaks alone are no description).
  let bestDescription = keep.description;
  for (const loser of losers) {
    if ((loser.description?.trim().length || 0) > (bestDescription?.trim().length || 0)) {
      bestDescription = loser.description;
    }
  }
  if (bestDescription && bestDescription !== keep.description) {
    updates.description = bestDescription;
  }

  // Gap fills: first loser (in id order) that has the field wins.
  for (const loser of losers) {
    if (updates.price === undefined && isMissingPrice(keep.price) && !isMissingPrice(loser.price)) {
      updates.price = loser.price!;
    }
    if (
      updates.imageUrl === undefined &&
      !hasRealEventImage(keep.imageUrl) &&
      hasRealEventImage(loser.imageUrl)
    ) {
      updates.imageUrl = loser.imageUrl!;
    }
    if (updates.location === undefined && isBlank(keep.location) && !isBlank(loser.location)) {
      updates.location = loser.location!;
    }
    if (updates.organizer === undefined && isBlank(keep.organizer) && !isBlank(loser.organizer)) {
      updates.organizer = loser.organizer!;
    }
    if (updates.zip === undefined && isBlank(keep.zip) && !isBlank(loser.zip)) {
      updates.zip = loser.zip!;
    }
  }

  // Engagement counts: highest in the group.
  const maxInterested = Math.max(
    keep.interestedCount ?? 0,
    ...losers.map((l) => l.interestedCount ?? 0)
  );
  if (maxInterested > (keep.interestedCount ?? 0)) {
    updates.interestedCount = maxInterested;
  }
  const maxGoing = Math.max(keep.goingCount ?? 0, ...losers.map((l) => l.goingCount ?? 0));
  if (maxGoing > (keep.goingCount ?? 0)) {
    updates.goingCount = maxGoing;
  }

  return Object.keys(updates).length > 0 ? updates : undefined;
}

const EASTERN_MINUTE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/**
 * Get time key in Eastern Time (America/New_York).
 * Format: YYYY-MM-DDTHH:MM
 */
function getTimeKey(date: Date): string {
  const parts = EASTERN_MINUTE.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';

  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

function prepareEvents(events: EventForDedup[]): PreparedEventForDedup[] {
  return events.map((event, index) => {
    const titleWordsOrdered = extractWordsOrdered(event.title);
    const titleWordSet = new Set(titleWordsOrdered);
    const venueKey = getVenueForEvent(event.organizer, event.location, event.title);

    return {
      ...event,
      index,
      dateKey: getDateStringEastern(event.startDate),
      timeKey: getTimeKey(event.startDate),
      normOrganizer: normalizeOrganizer(event.organizer),
      normTitle: normalizeTitle(event.title),
      titleWordsOrdered,
      titleWordSet,
      venueKey,
      knownVenue: venueKey ? isKnownVenue(venueKey) : false,
    };
  });
}

/**
 * Find duplicate events and determine which to keep/remove.
 * Returns groups of duplicates with decisions.
 */
export function findDuplicates(events: EventForDedup[]): DuplicateGroup[] {
  const duplicateGroups: DuplicateGroup[] = [];
  const processed = new Set<string>();
  // Camp events (lib/camps/feedEvents.ts) are one per camp by construction and never take part:
  // method E would merge two camps at one venue on one shared word ("camp")
  // Venues' own rows go first: each collects its copies before two copies of different shows can
  // merge with each other, which the looser rules below allow.
  const isOwn = (event: EventForDedup) => Number(event.source === 'VENUE_CALENDAR');
  const preparedEvents = prepareEvents(
    events.filter((event) => event.source !== 'CAMPS').sort((a, b) => isOwn(b) - isOwn(a))
  );
  const eventById = new Map(preparedEvents.map((event) => [event.id, event]));
  const eventsByDate = new Map<string, PreparedEventForDedup[]>();

  for (const event of preparedEvents) {
    const group = eventsByDate.get(event.dateKey);
    if (group) {
      group.push(event);
    } else {
      eventsByDate.set(event.dateKey, [event]);
    }
  }

  for (const dateEvents of eventsByDate.values()) {
    if (dateEvents.length < 2) continue;

    dateEvents.sort((a, b) => a.index - b.index);

    const timeGroups = new Map<string, PreparedEventForDedup[]>();
    const venueGroups = new Map<string, PreparedEventForDedup[]>();

    for (const event of dateEvents) {
      const timeGroup = timeGroups.get(event.timeKey);
      if (timeGroup) {
        timeGroup.push(event);
      } else {
        timeGroups.set(event.timeKey, [event]);
      }

      if (event.venueKey) {
        const venueGroup = venueGroups.get(event.venueKey);
        if (venueGroup) {
          venueGroup.push(event);
        } else {
          venueGroups.set(event.venueKey, [event]);
        }
      }
    }

    for (let i = 0; i < dateEvents.length; i++) {
      const event1 = dateEvents[i];
      if (processed.has(event1.id)) continue;

      const duplicates: { event: PreparedEventForDedup; method: string }[] = [];

      const candidateIds = new Set<string>();
      const timeGroup = timeGroups.get(event1.timeKey) ?? [];
      for (const candidate of timeGroup) {
        if (candidate.index > event1.index) candidateIds.add(candidate.id);
      }

      if (event1.venueKey) {
        const venueGroup = venueGroups.get(event1.venueKey) ?? [];
        for (const candidate of venueGroup) {
          if (candidate.index > event1.index) candidateIds.add(candidate.id);
        }
      }

      if (candidateIds.size === 0) continue;

      // Nearest start time first, so a copy with the wrong hour can't take the place of the right one
      const timeOff = (event: PreparedEventForDedup) =>
        Math.abs(event.startDate.getTime() - event1.startDate.getTime());
      const candidates = Array.from(candidateIds)
        .map((id) => eventById.get(id))
        .filter((event): event is PreparedEventForDedup => Boolean(event))
        .sort((a, b) => timeOff(a) - timeOff(b) || a.index - b.index);

      for (const event2 of candidates) {
        if (processed.has(event2.id)) continue;
        // Checked against every row already in the group, so a third-party copy can't pull two
        // branches, or two showings, into one group.
        if (
          isConflict(event1, event2) ||
          duplicates.some(({ event }) => isConflict(event, event2))
        ) {
          continue;
        }

        // Pre-compute common values
        const sameOrganizer = event1.normOrganizer === event2.normOrganizer;
        const sameTime = event1.timeKey === event2.timeKey;
        const sameDate = event1.dateKey === event2.dateKey;
        const sameVenue =
          Boolean(event1.venueKey) &&
          Boolean(event2.venueKey) &&
          event1.venueKey === event2.venueKey;
        const bothKnownVenue = sameVenue && event1.knownVenue && event2.knownVenue;

        let matchedMethod: string | null = null;
        let sharedTitleWords: number | null = null;
        const getSharedTitleWords = () => {
          if (sharedTitleWords === null) {
            sharedTitleWords = countSharedTitleWordsFromSets(
              event1.titleWordSet,
              event2.titleWordSet
            );
          }
          return sharedTitleWords;
        };

        // Method A: Same organizer + Same time + Share 2+ significant words in title
        // (Strengthened from 1 word to 2 words)
        // Only apply if both events have organizers (not empty strings)
        const org1 = event1.normOrganizer;
        const org2 = event2.normOrganizer;
        if (!matchedMethod && org1 && org2 && sameOrganizer && sameTime) {
          const sharedWords = getSharedTitleWords();
          if (sharedWords >= 2) {
            matchedMethod = 'A';
          }
        }

        // Method B: Exact same title + Same time + Similar descriptions (10+ shared words)
        if (!matchedMethod && sameTime) {
          if (event1.normTitle === event2.normTitle) {
            const sharedDescWords = countSharedDescriptionWordsPrepared(event1, event2);
            if (sharedDescWords >= 10) {
              matchedMethod = 'B';
            }
          }
        }

        // Method C: Same time + N+ consecutive significant words in title (N based on length)
        // (Relaxed for short titles)
        if (!matchedMethod && sameTime) {
          if (
            titlesShareOrderedWordsPrepared(event1.titleWordsOrdered, event2.titleWordsOrdered) &&
            (sameVenue ||
              [...event1.titleWordSet].some(
                (word) =>
                  event2.titleWordSet.has(word) &&
                  !OCCASION_WORDS.has(word) &&
                  !/^20\d\d$/.test(word)
              ))
          ) {
            matchedMethod = 'C';
          }
        }

        // Method D: Same venue + Same date + 2+ shared title words
        // (New - catches cross-source duplicates)
        if (!matchedMethod && sameVenue && sameDate) {
          const sharedWords = getSharedTitleWords();
          if (sharedWords >= 2) {
            matchedMethod = 'D';
          }
        }

        // Method E: Known venue + Same date + Any title word overlap
        // (New - aggressive matching for known venues on same day)
        if (!matchedMethod && bothKnownVenue && sameDate) {
          // A word from the venue's own name says nothing: the Art Museum's yoga and talk are both "art"
          const venueWords = new Set(event1.venueKey!.split(' '));
          const telling = [...event1.titleWordSet].some(
            (word) => event2.titleWordSet.has(word) && !venueWords.has(word)
          );
          if (telling) {
            matchedMethod = 'E';
          }
        }

        if (matchedMethod) {
          duplicates.push({ event: event2, method: matchedMethod });
          processed.add(event2.id);
        }
      }

      if (duplicates.length > 0) {
        // Find the best event to keep among all duplicates
        let keep: EventForDedup = event1;
        const remove: EventForDedup[] = [];
        const methods: string[] = [];

        for (const { event: dup, method } of duplicates) {
          methods.push(method);
          const winner = chooseEventToKeep(keep, dup);
          if (winner.id === dup.id) {
            remove.push(keep);
            keep = dup;
          } else {
            remove.push(dup);
          }
        }

        duplicateGroups.push({
          keep,
          remove,
          method: methods.join(','),
          fieldUpdates: mergeFields(keep, remove),
        });
        processed.add(event1.id);
      }
    }
  }

  return duplicateGroups;
}

/**
 * Get IDs of events to remove (the losers in duplicate groups)
 */
export function getIdsToRemove(duplicateGroups: DuplicateGroup[]): string[] {
  const ids: string[] = [];
  for (const group of duplicateGroups) {
    for (const event of group.remove) {
      ids.push(event.id);
    }
  }
  return ids;
}

/**
 * Get the salvaged-data writes to apply to kept events, in the order the
 * duplicate groups were found. Apply these BEFORE soft-deleting the losers, so
 * a mid-run failure cannot leave data stranded on a row that is now hidden.
 */
export function getFieldUpdates(
  duplicateGroups: DuplicateGroup[]
): { id: string; fields: MergedFields }[] {
  const updates: { id: string; fields: MergedFields }[] = [];
  for (const group of duplicateGroups) {
    if (group.fieldUpdates) {
      updates.push({ id: group.keep.id, fields: group.fieldUpdates });
    }
  }
  return updates;
}
