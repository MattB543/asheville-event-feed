/**
 * Bountiful Cities scraper - public Google Calendar (ICS)
 *
 * The calendar embedded at bountifulcities.org/calendar: no-cost produce Share Markets, community
 * garden workdays, workshops, plant sales and potlucks. Recurring series are expanded by
 * lib/scrapers/icalendar.ts.
 *
 * Known limit, shared with the other calendar scrapers: a date cancelled after we stored it stays
 * in the feed, because the calendar page it links to still loads.
 */

import { type ScrapedEvent } from './types';
import { debugSave } from './base';
import { expandCalendar, type CalendarEntry } from './icalendar';
import { fetchWithRetry } from '@/lib/utils/retry';
import { decodeHtmlEntities, stripHtml, tryExtractPrice } from '@/lib/utils/parsers';

const CALENDAR_ICS_URL =
  'https://calendar.google.com/calendar/ical/rcife1drre74ovtk05b6a9215s%40group.calendar.google.com/public/basic.ics';
const CALENDAR_PAGE_URL = 'https://www.bountifulcities.org/calendar';
const ORGANIZER = 'Bountiful Cities';
// Weekly workdays repeat forever, so a long window would fill the feed with them.
const LOOKAHEAD_DAYS = 60;

// Calendar entries that aren't public events: the newsletter reminder, garden rentals, staff days,
// booked school and company groups, meetings, and anything marked cancelled. Judged against every
// title the calendar has used since 2020; it is a word list, so a new kind of entry can slip by.
const NOT_PUBLIC_TITLE =
  /newsletter|private|rental|reservation|staff|rehearsal|meeting|tabling|orientation|service day|americorps|volunteer group|volunteers? at|students? (?:at|workday|volunteers|tour)|cancel+ed|virtual/i;
const VIDEO_CALL_LOCATION = /meet\.google\.com|zoom\.us|video call/i;
const FREE_TITLE = /no[- ]cost|\bfree\b|share market|workday/i;

// Some entries leave the location blank and only name the garden in the title.
const GARDEN_ADDRESSES: [RegExp, string][] = [
  [
    /carver/i,
    'Dr. George Washington Carver Edible Park, 30 George Washington Carver Ave, Asheville, NC 28801',
  ],
  [/pearson/i, 'Pearson Garden, 408 Pearson Dr, Asheville, NC 28801'],
];

function cleanText(html: string | undefined): string | undefined {
  if (typeof html !== 'string') return undefined;
  const text = stripHtml(html.replace(/<br\s*\/?>|<\/p>/gi, '\n'))
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text || undefined;
}

function locationFor(title: string, raw: string | undefined): string | undefined {
  const location = cleanText(raw)?.replace(/,\s*USA$/i, '');
  if (location) return location;
  return GARDEN_ADDRESSES.find(([pattern]) => pattern.test(title))?.[1];
}

function buildEvent(entry: CalendarEntry, id: string, startDate: Date): ScrapedEvent | null {
  if (typeof entry.summary !== 'string' || entry.status === 'CANCELLED') return null;
  const title = decodeHtmlEntities(entry.summary).replace(/\s+/g, ' ').trim();
  if (!title || NOT_PUBLIC_TITLE.test(title)) return null;
  if (typeof entry.location === 'string' && VIDEO_CALL_LOCATION.test(entry.location)) return null;

  // No place to send anyone: the entry is a note to staff or isn't filled in yet.
  const location = locationFor(title, entry.location);
  if (!location) return null;

  const description = cleanText(entry.description);
  return {
    sourceId: `bountifulcities-${id}`,
    source: 'BOUNTIFUL_CITIES',
    title,
    description,
    startDate,
    location,
    zip: location.match(/\b28\d{3}\b/)?.[0],
    organizer: ORGANIZER,
    price: FREE_TITLE.test(title) ? 'Free' : tryExtractPrice(description, 'Unknown', ORGANIZER),
    // Every event shares the one calendar page, so the fragment is what makes the URL unique.
    url: `${CALENDAR_PAGE_URL}#${id}`,
  };
}

/** Every timed, public, in-person event starting between `now` and `horizon`. */
export async function eventsFromCalendar(
  ics: string,
  now: Date,
  horizon: Date
): Promise<ScrapedEvent[]> {
  // expandCalendar skips all-day entries: the calendar has had one in five years.
  const occurrences = await expandCalendar(ics, now, horizon);
  return occurrences
    .map(({ entry, id, startDate }) => buildEvent(entry, id, startDate))
    .filter((event): event is ScrapedEvent => event !== null);
}

export async function scrapeBountifulCities(): Promise<ScrapedEvent[]> {
  console.log('[BountifulCities] Fetching calendar...');
  // Throws on a failed fetch or an unreadable feed, so the scrape job records a failure
  // instead of a healthy-looking 0 events.
  const response = await fetchWithRetry(
    CALENDAR_ICS_URL,
    { cache: 'no-store' },
    { maxRetries: 3, baseDelay: 1000 }
  );
  const ics = await response.text();
  await debugSave('bountifulcities-01-raw.ics', ics);

  const now = new Date();
  const horizon = new Date(now.getTime() + LOOKAHEAD_DAYS * 86400000);
  const events = await eventsFromCalendar(ics, now, horizon);
  await debugSave('bountifulcities-02-events.json', events);
  console.log(`[BountifulCities] Found ${events.length} events in the next ${LOOKAHEAD_DAYS} days`);
  return events;
}
