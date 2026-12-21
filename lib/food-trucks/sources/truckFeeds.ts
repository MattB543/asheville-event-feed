/** Trucks whose own site has a calendar code can read. */

import { expandCalendar, type CalendarEntry } from '@/lib/scrapers/icalendar';
import { parseAsEastern } from '@/lib/utils/timezone';
import { FOOD_TRUCK_PLACES } from '../directory';
import { placeMatcher } from '../match';
import type { RawStop } from '../types';
import {
  cleanText,
  clock,
  dateWithoutYear,
  easternTimes,
  isPublicStop,
  placeFromTitle,
  splitNameAndAddress,
  type ReadRange,
} from './scheduleParts';
import { fetchPage } from './truckPages';

export async function fetchText(url: string, signal: AbortSignal): Promise<string> {
  return (await fetchPage(url, signal)).text();
}

function inRange(stops: RawStop[], { today, until }: ReadRange): RawStop[] {
  return stops.filter((stop) => stop.date >= today && stop.date <= until);
}

// Google Calendar (iCal) ---------------------------------------------------------------------

/** The titles say where the truck is; one that doesn't look like a place is left out. */
export async function parseTruckCalendar(
  ics: string,
  truckName: string,
  { today, until }: Pick<ReadRange, 'today' | 'until'>,
  isKnown: (name: string) => boolean
): Promise<RawStop[]> {
  const occurrences = await expandCalendar(
    ics,
    parseAsEastern(today, '00:00:00'),
    parseAsEastern(until, '23:59:59')
  );
  return occurrences.flatMap(({ entry, startDate }) => {
    const title = cleanText(entry.summary ?? '');
    if (entry.status === 'CANCELLED' || !isPublicStop(title)) return [];
    const place = placeFromTitle(title, cleanText(entry.location ?? ''), isKnown);
    if (!place) return [];
    // A date in a series has only its own start, so its end is the series' length after it
    const { end } = entry as CalendarEntry & { end?: Date };
    const length = end && entry.start ? end.getTime() - entry.start.getTime() : 0;
    const times = easternTimes(startDate, new Date(startDate.getTime() + length));
    return [{ truckName, ...times, ...place }];
  });
}

export async function readGoogleCalendar(
  calendarId: string,
  truckName: string,
  range: ReadRange
): Promise<RawStop[]> {
  const url = `https://calendar.google.com/calendar/ical/${encodeURIComponent(calendarId)}/public/basic.ics`;
  const findPlace = placeMatcher(FOOD_TRUCK_PLACES);
  return parseTruckCalendar(
    await fetchText(url, range.signal),
    truckName,
    range,
    (name) => findPlace({ name }) !== null
  );
}

// Elfsight event calendar ---------------------------------------------------------------------

interface ElfsightMoment {
  date: string;
  time?: string | null;
}

interface ElfsightEvent {
  name: string;
  start: ElfsightMoment;
  end?: ElfsightMoment | null;
  isAllDay?: boolean;
}

/** SHOUTED NAMES as Shouted Names; anything with a lowercase letter is left alone */
function calmCapitals(name: string): string {
  if (/[a-z]/.test(name)) return name;
  return name.toLowerCase().replace(/(^|[\s(-])(\w)/g, (_, gap: string, first: string) => {
    return gap + first.toUpperCase();
  });
}

/** The place and its address are one run-on title. Repeating events (it has none) count once. */
export function parseElfsight(json: string, widgetId: string, truckName: string): RawStop[] {
  const reply = JSON.parse(json) as {
    data?: { widgets?: Record<string, { data?: { settings?: { events?: ElfsightEvent[] } } }> };
  };
  const events = reply.data?.widgets?.[widgetId]?.data?.settings?.events;
  if (!Array.isArray(events)) throw new Error(`${truckName}: the calendar widget has changed`);
  return events.flatMap((event) => {
    if (!isPublicStop(event.name)) return [];
    const { placeName, address } = splitNameAndAddress(event.name);
    const start = event.isAllDay ? null : event.start.time || null;
    const end = event.isAllDay || !start ? null : event.end?.time || null;
    return [
      {
        truckName,
        date: event.start.date,
        start,
        end: end === start ? null : end,
        placeName: calmCapitals(placeName),
        ...(address ? { address } : {}),
      },
    ];
  });
}

export async function readElfsight(
  widgetId: string,
  site: string,
  truckName: string,
  range: ReadRange
): Promise<RawStop[]> {
  const url = `https://core.service.elfsight.com/p/boot/?page=${encodeURIComponent(site)}&w=${widgetId}`;
  return inRange(parseElfsight(await fetchText(url, range.signal), widgetId, truckName), range);
}

// SpotHopper events page ----------------------------------------------------------------------

/** SpotHopper fills restaurant sites with these on its own; they aren't truck stops */
const HOLIDAY_PROMO =
  /\b(?:day|eve|christmas|thanksgiving|halloween|easter|hanukkah|mardi gras|cinco de mayo|super bowl)\b/i;

/** Reads the page's month grid, where weekly nights are already spelled out date by date. */
export function parseSpotHopper(html: string, truckName: string): RawStop[] {
  const days = html.split(/(?=<div[^>]*\bday-card\b)/).slice(1);
  if (days.length < 28) throw new Error(`${truckName}: the events page has no calendar`);
  return days.flatMap((day) => {
    const date = /data-date="(\d{4}-\d{2}-\d{2})"/.exec(day)?.[1];
    if (!date) throw new Error(`${truckName}: the events calendar has changed`);
    const events = day.matchAll(/class="ev-time">([^<]*)<[\s\S]*?class="ev-title">([^<]*)</g);
    return [...events].flatMap(([, time, rawTitle]) => {
      const title = cleanText(rawTitle);
      if (!isPublicStop(title) || HOLIDAY_PROMO.test(title)) return [];
      const [start, end] = time.split('-').map(clock);
      return [
        {
          truckName,
          date,
          start: start ?? null,
          end: end ?? null,
          placeName: title.replace(/\s+(?:pizza\s+)?nights?$/i, ''),
        },
      ];
    });
  });
}

export async function readSpotHopper(
  url: string,
  truckName: string,
  range: ReadRange
): Promise<RawStop[]> {
  return inRange(parseSpotHopper(await fetchText(url, range.signal), truckName), range);
}

// GoDaddy calendar ----------------------------------------------------------------------------

interface GoDaddyEvent {
  title: string;
  location?: string;
  start: string;
  end?: string;
  allDay?: boolean;
}

export function parseGoDaddy(json: string, truckName: string): RawStop[] {
  const { events } = JSON.parse(json) as { events?: GoDaddyEvent[] };
  if (!Array.isArray(events)) throw new Error(`${truckName}: the calendar has changed`);
  return events.flatMap((event) => {
    const title = cleanText(event.title);
    if (event.allDay || !isPublicStop(title)) return [];
    const address = event.location?.replace(/, USA$/, '');
    return [
      {
        truckName,
        ...easternTimes(new Date(event.start), event.end ? new Date(event.end) : null),
        placeName: title,
        ...(address ? { address } : {}),
      },
    ];
  });
}

export async function readGoDaddy(
  url: string,
  truckName: string,
  range: ReadRange
): Promise<RawStop[]> {
  return inRange(parseGoDaddy(await fetchText(url, range.signal), truckName), range);
}

// Squarespace events --------------------------------------------------------------------------

interface SquarespaceEvent {
  title: string;
  startDate: number;
  endDate?: number;
  fullUrl: string;
  location?: {
    addressTitle?: string;
    addressLine1?: string;
    addressLine2?: string;
    markerLat?: number;
    markerLng?: number;
  };
}

export function parseSquarespace(json: string, pageUrl: string, truckName: string): RawStop[] {
  const { upcoming } = JSON.parse(json) as { upcoming?: SquarespaceEvent[] };
  if (!Array.isArray(upcoming)) throw new Error(`${truckName}: the events page has changed`);
  return upcoming.flatMap((event) => {
    const title = cleanText(event.title);
    const { addressTitle, addressLine1, addressLine2, markerLat, markerLng } = event.location ?? {};
    const placeName = addressTitle?.trim() || title.split('@').pop()!.trim();
    if (!isPublicStop(title) || !isPublicStop(placeName)) return [];
    return [
      {
        truckName,
        ...easternTimes(new Date(event.startDate), event.endDate ? new Date(event.endDate) : null),
        placeName,
        // Without an address the marker is Squarespace's own office in New York
        ...(addressLine1
          ? {
              address: [addressLine1, addressLine2].filter(Boolean).join(', '),
              lat: markerLat,
              lng: markerLng,
            }
          : {}),
        url: new URL(event.fullUrl, pageUrl).href,
      },
    ];
  });
}

export async function readSquarespace(
  pageUrl: string,
  truckName: string,
  range: ReadRange
): Promise<RawStop[]> {
  const json = await fetchText(`${pageUrl}?format=json`, range.signal);
  return inRange(parseSquarespace(json, pageUrl, truckName), range);
}

// Munchy's own schedule page ------------------------------------------------------------------

export function parseMunchys(html: string, truckName: string, today: string): RawStop[] {
  if (!/days are shown/i.test(html)) throw new Error(`${truckName}: the schedule page has changed`);
  return [...html.matchAll(/<article class="event">([\s\S]*?)<\/article>/g)].flatMap(([, item]) => {
    const day = /class="date">(\w+), (\w+) (\d{1,2})</.exec(item);
    const placeName = cleanText(/<strong>([\s\S]*?)<\/strong>/.exec(item)?.[1] ?? '');
    const [time = '', address = ''] = [...item.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((match) =>
      cleanText(match[1])
    );
    if (!day) throw new Error(`${truckName}: the schedule page has changed`);
    if (!isPublicStop(placeName)) return [];
    const [start, end] = time.split('–').map(clock);
    return [
      {
        truckName,
        date: dateWithoutYear(day[1], day[2], Number(day[3]), today),
        start: start ?? null,
        end: end ?? null,
        placeName,
        ...(address ? { address: address.replace(/, USA$/, '') } : {}),
      },
    ];
  });
}

export async function readMunchys(
  url: string,
  truckName: string,
  range: ReadRange
): Promise<RawStop[]> {
  return inRange(parseMunchys(await fetchText(url, range.signal), truckName, range.today), range);
}
