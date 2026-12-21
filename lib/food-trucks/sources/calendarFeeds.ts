/**
 * Schedules that are real calendars: Google Calendar, The Events Calendar (WordPress), Elfsight and
 * SpotHopper. Venues and trucks both use these.
 */

import { expandCalendar, type CalendarEntry } from '@/lib/scrapers/icalendar';
import { decodeHtmlEntities } from '@/lib/utils/parsers';
import { parseAsEastern } from '@/lib/utils/timezone';
import { addDays } from '../hours';
import type { RawStop } from '../types';
import { fetchText } from './fetch';
import { easternTimes, timeRange, type ReadRange } from './parse';

export type Reader = (range: ReadRange) => Promise<RawStop[]>;

const DAY_MS = 86_400_000;

/** When something is, as the page will show it */
type Slot = Pick<RawStop, 'date' | 'start' | 'end'>;

// ---------------------------------------------------------------------------
// Google Calendar
// ---------------------------------------------------------------------------

/**
 * Two things in these calendars that ordinary iCal reading loses:
 *
 * - Dry Falls keeps blank weekly "Food Truck:" series and books trucks over single dates. Many of
 *   those bookings claim to replace an occurrence in 1969, so readers drop them. Here every
 *   replacement becomes an entry of its own, and its series skips the date it replaces.
 * - An all-day entry still names a truck and a day. It becomes noon UTC, 7 or 8 AM the same Eastern
 *   day, so that a day stays 24 hours long when the clocks change.
 */
export function detachReplacements(ics: string): string {
  const text = ics
    .replace(/\r?\n[ \t]/g, '')
    .replace(/^(DTSTART|DTEND|EXDATE|RECURRENCE-ID);VALUE=DATE:(\d{8})/gm, '$1:$2T120000Z')
    // An all-day series runs through its last date, not up to its midnight
    .replace(/^(RRULE:.*UNTIL=\d{8})(?!T)/gm, '$1T235959Z');
  const uidOf = (block: string) => block.match(/^UID:(.*)$/m)?.[1].trim() ?? '';
  const replacedDates = new Map<string, string[]>();
  let count = 0;
  const events = (text.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) ?? [])
    .map((block) => {
      const replaced = block.match(/^RECURRENCE-ID(.*)$/m)?.[1].trim();
      if (!replaced) return block;
      const uid = uidOf(block);
      replacedDates.set(uid, [...(replacedDates.get(uid) ?? []), `EXDATE${replaced}`]);
      return block
        .replace(/^RECURRENCE-ID.*\r?\n/m, '')
        .replace(/^UID:.*$/m, `UID:replacement-${count++}`);
    })
    .map((block) => {
      const dates = replacedDates.get(uidOf(block)) ?? [];
      return block.replace('END:VEVENT', [...dates, 'END:VEVENT'].join('\r\n'));
    });
  if (events.length === 0) return text;
  const header = text.slice(0, text.indexOf('BEGIN:VEVENT'));
  return `${header}${events.join('\r\n')}\r\nEND:VCALENDAR\r\n`;
}

export interface IcsEntry extends Slot {
  title: string;
  location: string;
  description: string;
}

/** Every entry in range, series expanded, less the cancelled ones. All-day ones have no times. */
export async function readIcs(
  ics: string,
  { today, until }: Pick<ReadRange, 'today' | 'until'>
): Promise<IcsEntry[]> {
  if (!ics.trimEnd().endsWith('END:VCALENDAR')) throw new Error('Not a complete iCal feed');
  const occurrences = await expandCalendar(
    detachReplacements(ics),
    parseAsEastern(today, '00:00:00'),
    parseAsEastern(until, '23:59:59')
  );
  return occurrences.flatMap(({ entry, startDate }) => {
    const { summary, location, description, status, start, end } = entry as CalendarEntry & {
      end?: Date;
    };
    if (status === 'CANCELLED') return [];
    // A date in a series has only its own start, so its end is the series' length after it
    const length = start && end ? end.getTime() - start.getTime() : 0;
    const times = easternTimes(startDate, new Date(startDate.getTime() + length));
    return {
      title: decodeHtmlEntities(summary ?? ''),
      location: decodeHtmlEntities(location ?? ''),
      description: description ?? '',
      ...times,
      ...(length >= DAY_MS ? { start: null, end: null } : {}),
    };
  });
}

export async function googleCalendar(id: string, range: ReadRange): Promise<IcsEntry[]> {
  const url = `https://calendar.google.com/calendar/ical/${encodeURIComponent(id)}/public/basic.ics`;
  return readIcs(await fetchText(url, range.signal), range);
}

// ---------------------------------------------------------------------------
// The Events Calendar (WordPress)
// ---------------------------------------------------------------------------

export interface TribePage {
  events: {
    title: string;
    url: string;
    start_date: string; // "2026-12-21 12:00:00", the venue's own clock
    end_date: string;
    all_day?: boolean;
    categories?: { name: string }[];
  }[];
  total_pages: number;
}

/** The "Food Truck" events of one page, less any whose title matches `except`. */
export function readTribe(page: TribePage, except?: RegExp): RawStop[] {
  if (!Array.isArray(page.events)) throw new Error('Calendar response has no events list');
  return page.events
    .filter((event) => event.categories?.some(({ name }) => /^food trucks?$/i.test(name)))
    .filter((event) => !except?.test(event.title))
    .map((event) => ({
      truckName: event.title,
      date: event.start_date.slice(0, 10),
      start: event.all_day ? null : event.start_date.slice(11, 16),
      end: event.all_day ? null : event.end_date.slice(11, 16),
      url: event.url,
    }));
}

export function tribe(site: string, except?: RegExp): Reader {
  return async ({ today, until, signal }) => {
    const stops: RawStop[] = [];
    // The API's own "next page" link drops the filters, so pages are asked for by number.
    // The category is checked here, not asked for: an unknown one is an error, not an empty list.
    for (let page = 1, pages = 1; page <= pages; page++) {
      const query = new URLSearchParams({
        start_date: today,
        end_date: `${until} 23:59:59`,
        per_page: '50',
        page: String(page),
      });
      const body = await fetchText(`${site}/wp-json/tribe/events/v1/events?${query}`, signal);
      const data = JSON.parse(body) as TribePage;
      stops.push(...readTribe(data, except));
      pages = data.total_pages;
      if (pages > 12) throw new Error(`Unexpectedly long calendar: ${pages} pages`);
    }
    return stops;
  };
}

// ---------------------------------------------------------------------------
// Elfsight (a widget holds its own events, or is a window onto a private Google Calendar)
// ---------------------------------------------------------------------------

export interface ElfsightWidget {
  public_widget_token?: string;
  settings?: { events?: unknown; integrationGoogleCalendar?: { source?: string } };
}

export async function fetchElfsight(
  id: string,
  page: string,
  signal: AbortSignal
): Promise<ElfsightWidget> {
  const url = `https://core.service.elfsight.com/p/boot/?${new URLSearchParams({ page, w: id })}`;
  const boot = JSON.parse(await fetchText(url, signal)) as {
    data?: { widgets?: Record<string, { data?: ElfsightWidget }> };
  };
  const widget = boot.data?.widgets?.[id]?.data;
  if (!widget) throw new Error('The calendar widget is gone');
  return widget;
}

interface ElfsightTime {
  date: string | null;
  dateTime: string | null; // "2026-12-22T14:00:00-05:00"
}

export interface ElfsightEvents {
  payload?: { name: string; start: ElfsightTime; end: ElfsightTime | null }[];
}

export function readElfsight(events: ElfsightEvents): RawStop[] {
  if (!Array.isArray(events.payload)) throw new Error('Widget response has no events list');
  return events.payload.map(({ name, start, end }) => ({
    truckName: name,
    ...(start.dateTime
      ? easternTimes(new Date(start.dateTime), end?.dateTime ? new Date(end.dateTime) : null)
      : { date: start.date ?? '', start: null, end: null }),
  }));
}

/** Hi-Wire's. The events in the widget's own settings are Elfsight's demo ones. */
export function elfsight(id: string, page: string): Reader {
  return async ({ today, until, signal }) => {
    const widget = await fetchElfsight(id, page, signal);
    const source = widget.settings?.integrationGoogleCalendar?.source;
    if (!widget.public_widget_token || !source) throw new Error('No calendar behind the widget');
    const query = new URLSearchParams({
      source,
      from: parseAsEastern(today, '00:00:00').toISOString(),
      to: parseAsEastern(addDays(until, 1), '00:00:00').toISOString(),
      timeZone: 'America/New_York',
      'widget-token': widget.public_widget_token,
    });
    const url = `https://widget-data.service.elfsight.com/api/events?${query}`;
    return readElfsight(JSON.parse(await fetchText(url, signal)) as ElfsightEvents);
  };
}

// ---------------------------------------------------------------------------
// SpotHopper (restaurant sites)
// ---------------------------------------------------------------------------

/** Every event of the page's calendar, which draws each day with the repeats filled in. */
export function readSpotHopper(html: string): (Slot & { title: string; eventId: string })[] {
  const days = html.split(/class="day-card/).slice(1);
  if (days.length < 28) throw new Error('The calendar is not on the page');
  return days.flatMap((day) => {
    const date = /data-date="([\d-]+)"/.exec(day)?.[1] ?? '';
    const events = day.matchAll(
      /data-event-id="(\d+)"[\s\S]*?class="ev-time">([^<]*)<[\s\S]*?class="ev-title">([^<]*)</g
    );
    return [...events].map(([, eventId, time, title]) => ({
      eventId,
      title: decodeHtmlEntities(title),
      date,
      ...timeRange(time),
    }));
  });
}
