/**
 * Which venue or organizer an event belongs to, for "email me when The Grey Eagle adds something".
 * Client-safe.
 */

import { OFFICIAL_TAGS_SET } from '@/lib/config/tagCategories';
import { KNOWN_CITIES } from '@/lib/utils/geo';
import { normalizeTop30KeyPart } from '@/lib/utils/top30Ranking';
import {
  extractVenueFromLocation,
  getCanonicalVenue,
  getVenueForEvent,
  normalizeVenueName,
} from '@/lib/utils/venues';
import { cleanFilters, type AlertFilters } from './filters';

export interface PlacedEvent {
  title: string;
  organizer?: string | null;
  location?: string | null;
}

// First parts of a location that name no venue
const NOT_A_VENUE = new Set([
  ...KNOWN_CITIES.map((city) => normalizeVenueName(city)),
  'downtown',
  'west',
  'north',
  'south',
  'east',
  'online',
  'virtual',
  'remote meeting',
  'tba',
  'tbd',
  'various locations',
  'multiple locations',
]);

// Nor is a time ("Trivia @ 7:30 pm") or a bare number
const TIME_OR_NUMBER = /^(?:[\d\s]|am\b|pm\b)+$/;

// What a listing has when it doesn't know who runs the event
const NO_ORGANIZER = /^(unknown|n\/?a|tba)$/i;

/** One name for a venue however it is written: "The Grey Eagle Taqueria" -> "grey eagle". */
export function venueKey(name: string): string {
  return getCanonicalVenue(name) ?? normalizeVenueName(name);
}

// The job asks this of the same few thousand events for every venue alert, and finding a known
// venue inside a longer location is slow
const venueKeys = new WeakMap<PlacedEvent, string | null>();

/** The venue an event is at, or null when its listing gives only an address or a town. */
export function eventVenueKey(event: PlacedEvent): string | null {
  let key = venueKeys.get(event);
  if (key === undefined) {
    key = findVenueKey(event);
    venueKeys.set(event, key);
  }
  return key;
}

function findVenueKey(event: PlacedEvent): string | null {
  const known = getVenueForEvent(event.organizer, event.location, event.title);
  if (known && !TIME_OR_NUMBER.test(known)) return known;
  const first = event.location?.split(',')[0].trim() ?? '';
  // A number and at least two more words ("10 Buxton Avenue"); "27 Club" is a venue's name
  if (!first || /^\d\S*\s+\S+\s+\S/.test(first)) return null;
  const key = normalizeVenueName(first);
  return key && !NOT_A_VENUE.has(key) && !TIME_OR_NUMBER.test(key) ? key : null;
}

/** The event's venue as its listing writes it, for showing. */
export function eventVenueName(event: PlacedEvent): string | null {
  const key = eventVenueKey(event);
  if (!key) return null;
  const names = [
    event.organizer,
    event.location?.split(',')[0],
    extractVenueFromLocation(event.location),
  ];
  const written = names.find((name) => name && venueKey(name) === key)?.trim();
  return written ?? key.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

export function isAtVenue(event: PlacedEvent, venue: string): boolean {
  const key = venueKey(venue);
  return (
    !!key &&
    (eventVenueKey(event) === key ||
      (!!event.organizer && normalizeVenueName(event.organizer) === key))
  );
}

export function isFromOrganizer(event: PlacedEvent, organizer: string): boolean {
  const key = normalizeTop30KeyPart(organizer);
  return !!key && normalizeTop30KeyPart(event.organizer) === key;
}

/** Who runs an event, or null when its listing doesn't say. */
export function eventOrganizer(event: PlacedEvent): string | null {
  const organizer = event.organizer?.trim();
  return organizer && !NO_ORGANIZER.test(organizer) ? organizer : null;
}

/**
 * What to offer on an event's page: its venue when that is one we know, otherwise its organizer,
 * otherwise its main tag.
 */
export function followFilters(
  event: PlacedEvent & { tags?: string[] | null }
): AlertFilters | null {
  const venue = getCanonicalVenue(eventVenueKey(event)) && eventVenueName(event);
  const organizer = eventOrganizer(event);
  const tag = event.tags?.find((name) => OFFICIAL_TAGS_SET.has(name));
  return (
    (venue && cleanFilters({ venue })) ||
    (organizer && cleanFilters({ organizer })) ||
    (tag && cleanFilters({ tagsInclude: [tag] })) ||
    null
  );
}
