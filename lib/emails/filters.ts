/**
 * What an email alert looks for: the events feed's own filters, saved with a label in plain words.
 * Client-safe, so the sign-up box shows the same words that are saved.
 */

import { getZipName } from '@/lib/config/zipNames';
import type { EventMatchFilters } from '@/lib/utils/eventFilterMatch';
import { getTodayStringEastern } from '@/lib/utils/timezone';
import { isRecord } from '@/lib/utils/validation';
import type { TimeOfDay } from '@/lib/types/filters';

/** Only what is set is present, so two alerts for the same thing are equal in the database. */
export interface AlertFilters {
  search?: string;
  venue?: string;
  organizer?: string;
  tagsInclude?: string[]; // Any of these
  tagsExclude?: string[];
  locations?: string[]; // As the feed has them: 'asheville' is the whole Asheville area
  zips?: string[];
  days?: number[]; // 0 = Sunday
  times?: TimeOfDay[];
  dateStart?: string; // YYYY-MM-DD, Eastern
  dateEnd?: string;
  price?: 'free' | 'under20' | 'under100';
  maxPrice?: number;
}

export type AlertKind = 'search' | 'thursday' | 'top30';
export type AlertFrequency = 'daily' | 'weekly';

/** One thing someone asks to be emailed about. */
export interface AlertRequest {
  kind: AlertKind;
  filters: AlertFilters;
  frequency: AlertFrequency;
}

/** Where on the site someone signed up. */
export const SIGNUP_PLACES = ['feed', 'event', 'emails', 'top30'] as const;
export type SignupPlace = (typeof SIGNUP_PLACES)[number];

export const MAX_ALERTS = 20;

export const FREQUENCY_LABELS: Record<AlertFrequency, string> = {
  // Short enough to read whole in a phone's select; the once-a-day limit is said beside it
  daily: 'When something new is added',
  weekly: 'Once a week, on Thursday',
};

const TIMES = ['morning', 'afternoon', 'evening'] as const;
const PRICES = ['free', 'under20', 'under100'] as const;
const MAX_TEXT = 60;
export const MAX_LIST = 25;
// Bytes of JSON. The filters are part of a unique index, which has room for about 2,700
const MAX_SIZE = 1500;

// Someone can ask for these words with an address that isn't theirs, and its owner sees them on the
// page that confirms, so nothing that could be a link or a message of its own gets through
const LINK_LIKE = /:\/\/|www\.|\w\.[a-z]{2,}(?:\/|\b)/i;
const CONTROL = /[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e]/;

/** The text trimmed, or null when it isn't a short plain phrase. */
function cleanText(value: unknown): string | null {
  if (typeof value !== 'string' || CONTROL.test(value)) return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text && text.length <= MAX_TEXT && !LINK_LIKE.test(text) ? text : null;
}

function cleanDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  return !isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : null;
}

/**
 * Filters from a request, checked and put in one fixed form (sorted, nothing empty), or null when
 * something in them is wrong or nothing narrows the events at all.
 */
export function cleanFilters(raw: unknown): AlertFilters | null {
  if (!isRecord(raw)) return null;
  const filters: AlertFilters = {};
  let ok = true;

  for (const key of ['search', 'venue', 'organizer'] as const) {
    if (raw[key] === undefined || raw[key] === '') continue;
    const text = cleanText(raw[key]);
    if (text) filters[key] = text;
    else ok = false;
  }

  const list = <T extends string | number>(
    value: unknown,
    clean: (item: unknown) => T | null
  ): T[] | undefined => {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length > MAX_LIST) {
      ok = false;
      return undefined;
    }
    const items = (value as unknown[]).map(clean);
    if (items.includes(null)) ok = false;
    const unique = [...new Set(items.filter((item): item is T => item !== null))].sort();
    return unique.length > 0 ? unique : undefined;
  };
  const oneOf =
    <T extends string>(allowed: readonly T[]) =>
    (item: unknown) =>
      allowed.find((option) => option === item) ?? null;

  const lists: Partial<AlertFilters> = {
    tagsInclude: list(raw.tagsInclude, cleanText),
    tagsExclude: list(raw.tagsExclude, cleanText),
    locations: list(raw.locations, cleanText),
    zips: list(raw.zips, (zip) => (typeof zip === 'string' && /^\d{5}$/.test(zip) ? zip : null)),
    days: list(raw.days, (day) =>
      typeof day === 'number' && Number.isInteger(day) && day >= 0 && day <= 6 ? day : null
    ),
    times: list(raw.times, oneOf(TIMES)),
  };
  // Every day, or every part of the day, is no filter
  if (lists.days?.length === 7) delete lists.days;
  if (lists.times?.length === TIMES.length) delete lists.times;
  for (const [key, value] of Object.entries(lists)) {
    if (value) Object.assign(filters, { [key]: value });
  }

  for (const key of ['dateStart', 'dateEnd'] as const) {
    if (raw[key] === undefined) continue;
    const date = cleanDate(raw[key]);
    if (date) filters[key] = date;
    else ok = false;
  }
  if (filters.dateStart && filters.dateEnd && filters.dateStart > filters.dateEnd) ok = false;

  if (raw.price !== undefined) {
    const price = oneOf(PRICES)(raw.price);
    if (price) filters.price = price;
    else ok = false;
  }
  if (raw.maxPrice !== undefined) {
    const max = raw.maxPrice;
    if (typeof max === 'number' && Number.isInteger(max) && max >= 0 && max <= 10000) {
      filters.maxPrice = max;
    } else ok = false;
  }

  if (!ok || Object.keys(filters).length === 0) return null;
  return new TextEncoder().encode(JSON.stringify(filters)).length <= MAX_SIZE ? filters : null;
}

/** A request from the sign-up box, checked, or null when it isn't one we offer. */
export function cleanRequest(raw: unknown): AlertRequest | null {
  if (!isRecord(raw)) return null;
  // Both come on Thursday; there is nothing to filter or choose
  if (raw.kind === 'thursday' || raw.kind === 'top30') {
    return { kind: raw.kind, filters: {}, frequency: 'weekly' };
  }
  if (raw.kind !== 'search') return null;
  const filters = cleanFilters(raw.filters);
  if (!filters) return null;
  const frequency =
    raw.frequency === 'daily' || raw.frequency === 'weekly'
      ? raw.frequency
      : defaultFrequency(filters);
  return { kind: 'search', filters, frequency };
}

/** Words, venues and organizers are narrow enough for daily; a tag on its own has a lot. */
export function defaultFrequency(filters: AlertFilters): AlertFrequency {
  return filters.search || filters.venue || filters.organizer ? 'daily' : 'weekly';
}

/** An alert for these filters, at the frequency that suits them. */
export function searchRequest(filters: AlertFilters): AlertRequest {
  return { kind: 'search', filters, frequency: defaultFrequency(filters) };
}

/**
 * The feed's filters as an alert, or null when nothing on screen can be one. "Today" and
 * "tomorrow" are left out (an alert is for what comes later), "this weekend" becomes any Friday to
 * Sunday, and the visitor's blocked hosts and hidden events stay on their own device.
 */
export function filtersFromFeed(
  feed: Omit<EventMatchFilters, 'blockedHosts' | 'blockedKeywords'>
): AlertFilters | null {
  const { dateFilter, customDateRange, priceFilter, customMaxPrice } = feed;
  return cleanFilters({
    search: feed.search,
    tagsInclude: feed.tagsInclude,
    tagsExclude: feed.tagsExclude,
    locations: feed.selectedLocations,
    zips: feed.selectedZips,
    times: feed.selectedTimes,
    ...(dateFilter === 'dayOfWeek' && { days: feed.selectedDays }),
    ...(dateFilter === 'weekend' && { days: [0, 5, 6] }),
    ...(dateFilter === 'custom' && {
      dateStart: customDateRange.start ?? undefined,
      dateEnd: customDateRange.end ?? undefined,
    }),
    ...(priceFilter !== 'any' && priceFilter !== 'custom' && { price: priceFilter }),
    ...(priceFilter === 'custom' && { maxPrice: customMaxPrice ?? undefined }),
  });
}

/** The feed with these filters on. A venue or organizer becomes the search, which reads both. */
export function feedPath(filters: AlertFilters): string {
  const params = new URLSearchParams();
  const name = (filters.venue ?? filters.organizer)?.replace(/^the\s+/i, '');
  const search = filters.search ?? name;
  if (search) params.set('search', search);
  if (filters.days) {
    params.set('dateFilter', 'dayOfWeek');
    params.set('days', filters.days.join(','));
  } else if (filters.dateStart || filters.dateEnd) {
    params.set('dateFilter', 'custom');
    // The feed reads an end date only with a start
    params.set('dateStart', filters.dateStart ?? getTodayStringEastern());
    if (filters.dateEnd) params.set('dateEnd', filters.dateEnd);
  }
  if (filters.times) params.set('times', filters.times.join(','));
  if (filters.price) params.set('priceFilter', filters.price);
  if (filters.maxPrice !== undefined) {
    params.set('priceFilter', 'custom');
    params.set('maxPrice', String(filters.maxPrice));
  }
  for (const key of ['tagsInclude', 'tagsExclude', 'locations', 'zips'] as const) {
    if (filters[key]) params.set(key, filters[key].join(','));
  }
  const query = params.toString();
  return `/events${query ? `?${query}` : ''}`;
}

const DAY_NAMES = [
  'Sundays',
  'Mondays',
  'Tuesdays',
  'Wednesdays',
  'Thursdays',
  'Fridays',
  'Saturdays',
];

/** "A", "A or B", "A, B or C", "A, B, C and 2 more" */
function joinWords(words: string[], last: 'and' | 'or', shown = 4): string {
  if (words.length > shown) {
    const cut = words.slice(0, shown - 1);
    return `${cut.join(', ')} and ${words.length - cut.length} more`;
  }
  if (words.length < 2) return words.join('');
  return `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`;
}

function shortDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
  });
}

function describeDays(days: number[]): string {
  if (days.length === 2 && days.includes(0) && days.includes(6)) return 'weekends';
  if (days.length === 3 && [0, 5, 6].every((day) => days.includes(day)))
    return 'Fridays to Sundays';
  // Monday first, so Saturday and Sunday stay together
  const ordered = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  return joinWords(
    ordered.map((day) => DAY_NAMES[day]),
    'and',
    6
  );
}

function describeDates(start?: string, end?: string): string {
  if (start && start === end) return ` on ${shortDate(start)}`;
  if (start && end) return ` from ${shortDate(start)} to ${shortDate(end)}`;
  if (start) return ` from ${shortDate(start)} on`;
  return end ? ` until ${shortDate(end)}` : '';
}

/** The filters in words: "Trivia in West Asheville on Thursdays in the evening, free". */
export function describeFilters(filters: AlertFilters): string {
  const { search, venue, organizer, tagsInclude, tagsExclude, zips, locations, days, times } =
    filters;
  const free = filters.price === 'free';
  const plain = !tagsInclude && !venue && !organizer;

  let label = tagsInclude ? joinWords(tagsInclude, 'or') : 'Anything';
  if (plain) label = free ? 'Free events' : 'Events';
  if (venue) label += ` at ${venue}`;
  if (organizer) label += ` from ${organizer}`;
  if (search) label += ` matching “${search}”`;

  // A zip is inside its town, so it says more
  const places = zips
    ? zips.map(getZipName)
    : locations?.map((place) => (place === 'asheville' ? 'Asheville' : place));
  if (places) label += ` in ${joinWords([...new Set(places)], 'or')}`;
  if (days) label += ` on ${describeDays(days)}`;
  if (times) {
    const parts = TIMES.filter((time) => times.includes(time));
    label += ` in the ${joinWords([...parts], 'or')}`;
  }
  label += describeDates(filters.dateStart, filters.dateEnd);
  if (free && !plain) label += ', free';
  if (filters.price === 'under20') label += ', $20 or less';
  if (filters.price === 'under100') label += ', $100 or less';
  if (filters.maxPrice !== undefined) label += `, $${filters.maxPrice} or less`;
  if (tagsExclude) label += `, but not ${joinWords(tagsExclude, 'or')}`;
  return label;
}

export function describeRequest(request: Pick<AlertRequest, 'kind' | 'filters'>): string {
  if (request.kind === 'thursday') return 'The Thursday email: 6 things to do on Fri, Sat, and Sun';
  if (request.kind === 'top30') return 'The weekly Top 30';
  return describeFilters(request.filters);
}
