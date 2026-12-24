/**
 * Which events are new for an alert. Pure, so the rules can be tested without a database.
 */

import type { DateFilterBounds } from '@/lib/utils/dateFilters';
import { matchesEventFilters, type EventMatchFilters } from '@/lib/utils/eventFilterMatch';
import { getDateStringEastern } from '@/lib/utils/timezone';
import { streetAddress } from '@/lib/utils/deduplication';
import {
  getEventOccurrences,
  normalizeTop30KeyPart,
  type DatedTop30Occurrence,
} from '@/lib/utils/top30Ranking';
import type { AlertFilters } from './filters';
import {
  eventOrganizer,
  eventVenueKey,
  isAtVenue,
  isFromOrganizer,
  type PlacedEvent,
} from './place';

/** What the "already listed" check reads of every event, past ones included. */
export interface ListedEvent {
  id: string;
  title: string;
  organizer: string | null;
  location: string | null;
  startDate: Date;
  createdAt: Date | null; // When we first listed it
}

type DatedEvent = Pick<ListedEvent, 'title' | 'organizer' | 'location' | 'startDate'>;

export interface AlertEvent extends ListedEvent {
  description: string | null;
  aiSummary: string | null;
  source: string;
  zip: string | null;
  price: string | null;
  imageUrl: string | null;
  tags: string[] | null;
  timeUnknown: boolean | null;
  score: number | null;
}

/** An event to send, with the other new dates of the same series. */
export interface NewEvent {
  event: AlertEvent;
  otherDates: AlertEvent[];
}

/** How far apart two dates of one series can be. Past it, it's the yearly festival coming back. */
export const SERIES_DAYS = 180;
const SERIES_MS = SERIES_DAYS * 24 * 60 * 60 * 1000;

/** Whether an event passes an alert's filters, by the feed's own rules. */
export function matchesAlert(
  event: AlertEvent,
  filters: AlertFilters,
  bounds: DateFilterBounds
): boolean {
  if (filters.venue && !isAtVenue(event, filters.venue)) return false;
  if (filters.organizer && !isFromOrganizer(event, filters.organizer)) return false;
  // The AI tags an event hours after we list it, and until then it could be what they don't want
  if (filters.tagsExclude && !event.tags?.length) return false;
  if (filters.dateStart || filters.dateEnd) {
    const day = getDateStringEastern(event.startDate);
    if (filters.dateStart && day < filters.dateStart) return false;
    if (filters.dateEnd && day > filters.dateEnd) return false;
  }

  // The rest is the feed's own filtering
  const feed: EventMatchFilters = {
    search: filters.search ?? '',
    dateFilter: filters.days ? 'dayOfWeek' : 'all',
    customDateRange: { start: null, end: null },
    selectedDays: filters.days ?? [],
    selectedTimes: filters.times ?? [],
    priceFilter: filters.price ?? (filters.maxPrice !== undefined ? 'custom' : 'any'),
    customMaxPrice: filters.maxPrice ?? null,
    tagsInclude: filters.tagsInclude ?? [],
    tagsExclude: filters.tagsExclude ?? [],
    selectedLocations: filters.locations ?? [],
    selectedZips: filters.zips ?? [],
    blockedHosts: [],
    blockedKeywords: [],
  };
  return matchesEventFilters(event, [event], feed, bounds);
}

/** The events that pass an alert's filters, worked out once for everyone with the same ones. */
export function eventMatcher(
  events: AlertEvent[],
  bounds: DateFilterBounds
): (filters: AlertFilters) => AlertEvent[] {
  const known = new Map<string, AlertEvent[]>();
  return (filters) => {
    const key = JSON.stringify(filters);
    const matching =
      known.get(key) ?? events.filter((event) => matchesAlert(event, filters, bounds));
    known.set(key, matching);
    return matching;
  };
}

/** Titles written alike. A title with no plain letters (all emoji) is compared as it is. */
export function titleKey(title: string): string {
  return normalizeTop30KeyPart(title) || title.trim().toLowerCase();
}

/** Every listed event by its title, to look up the other dates of a series. */
export function indexByTitle(listed: ListedEvent[]): Map<string, ListedEvent[]> {
  const index = new Map<string, ListedEvent[]>();
  for (const event of listed) {
    const key = titleKey(event.title);
    const same = index.get(key);
    if (same) same.push(event);
    else index.set(key, [event]);
  }
  return index;
}

/** Where an event is: its venue, or else its street address. Null when all we know is the town. */
export function eventPlaceKey(event: PlacedEvent): string | null {
  const { number, name } = streetAddress(event.location);
  return eventVenueKey(event) ?? (number && name ? `${number} ${name}` : null);
}

/**
 * Two dates of one series, or two sources' copies of one event: same title, and the same organizer,
 * venue or street address. A town in common isn't enough: many bars have an "Open Mic".
 */
export function isSameSeries(a: DatedEvent, b: DatedEvent): boolean {
  if (titleKey(a.title) !== titleKey(b.title)) return false;
  if (Math.abs(a.startDate.getTime() - b.startDate.getTime()) > SERIES_MS) return false;
  const organizer = eventOrganizer(a);
  if (organizer && isFromOrganizer(b, organizer)) return true;
  const place = eventPlaceKey(a);
  return place !== null && place === eventPlaceKey(b);
}

/**
 * The events to send for one alert, best first, from the ones that match it (in date order): we
 * first listed them after the alert was made, and neither they nor another date of the same series
 * was listed before that or sent already. Asking "listed since the alert was made and not sent yet",
 * not "listed since the last run", is what lets a tag the AI adds hours later still count.
 */
export function newEventsForAlert(
  alert: { createdAt: Date },
  sent: ReadonlySet<string>,
  matching: AlertEvent[],
  listedByTitle: Map<string, ListedEvent[]>
): NewEvent[] {
  const isOld = (event: ListedEvent) =>
    !event.createdAt || event.createdAt <= alert.createdAt || sent.has(event.id);

  const groups = new Map<string, NewEvent[]>(); // By title
  for (const event of matching) {
    if (isOld(event)) continue;
    const key = titleKey(event.title);
    const others = listedByTitle.get(key) ?? [];
    if (others.some((other) => other.id !== event.id && isOld(other) && isSameSeries(other, event)))
      continue;
    const sameTitle = groups.get(key) ?? [];
    const group = sameTitle.find((candidate) => isSameSeries(candidate.event, event));
    if (group) group.otherDates.push(event);
    else groups.set(key, [...sameTitle, { event, otherDates: [] }]);
  }
  // Sorting is stable, so events with the same score stay in date order
  return [...groups.values()].flat().sort((a, b) => (b.event.score ?? -1) - (a.event.score ?? -1));
}

/**
 * What's in the Top 30 and wasn't sent for this alert yet, with each one's place in the list. The
 * first time that is all of it. Another date of one they had isn't new, nor is one that dropped off
 * the list and came back.
 */
export function newInTop30<
  T extends DatedEvent & { id: string; top30Occurrences?: DatedTop30Occurrence[] | null },
>(
  top30: T[],
  sent: ReadonlySet<string>,
  listedByTitle: Map<string, ListedEvent[]>
): { event: T; rank: number }[] {
  const wasSent = (event: T) =>
    getEventOccurrences(event).some(({ id }) => sent.has(id)) ||
    (listedByTitle.get(titleKey(event.title)) ?? []).some(
      (other) => sent.has(other.id) && isSameSeries(other, event)
    );
  return top30.map((event, i) => ({ event, rank: i + 1 })).filter(({ event }) => !wasSent(event));
}
