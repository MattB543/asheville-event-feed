/** Schedules that are real calendars: Google Calendar, The Events Calendar (WordPress), Elfsight. */

import { BROWSER_HEADERS } from '@/lib/scrapers/base';
import { expandCalendar, type CalendarEntry } from '@/lib/scrapers/icalendar';
import { fetchWithRetry } from '@/lib/utils/retry';
import { getDateStringEastern, parseAsEastern } from '@/lib/utils/timezone';
import type { RawStop, StopSource } from '../types';
import { addDays } from './venueText';

export type Range = Parameters<StopSource['read']>[0];
export type Reader = (range: Range) => Promise<RawStop[]>;

/** One request, retried once. */
export async function get(url: string, signal: AbortSignal): Promise<string> {
  const response = await fetchWithRetry(
    url,
    { cache: 'no-store', signal, headers: BROWSER_HEADERS },
    { maxRetries: 2, timeoutMs: 20000 }
  );
  return response.text();
}

const EASTERN_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

// ---------------------------------------------------------------------------
// Google Calendar
// ---------------------------------------------------------------------------

/**
 * Two things in these calendars that ordinary iCal reading loses:
 *
 * - Dry Falls keeps blank weekly "Food Truck:" series and books trucks over single dates. Many of
 *   those bookings claim to replace an occurrence in 1969, so readers drop them. Here every
 *   replacement becomes an entry of its own, and its series skips the date it replaces.
 * - An all-day entry still names a truck and a day. It becomes noon to noon: no length, no times.
 */
export function detachReplacements(ics: string): string {
  const text = ics
    .replace(/\r?\n[ \t]/g, '')
    .replace(
      /^(DTSTART|DTEND|EXDATE|RECURRENCE-ID);VALUE=DATE:(\d{8})/gm,
      '$1;TZID=America/New_York:$2T120000'
    );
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

/** `only` keeps the entries whose title matches, for a calendar that holds more than trucks. */
export async function readIcs(
  ics: string,
  { today, until }: Pick<Range, 'today' | 'until'>,
  only?: RegExp
): Promise<RawStop[]> {
  if (!ics.trimEnd().endsWith('END:VCALENDAR')) throw new Error('Not a complete iCal feed');
  const occurrences = await expandCalendar(
    detachReplacements(ics),
    parseAsEastern(today, '00:00:00'),
    parseAsEastern(until, '23:59:59')
  );
  return occurrences.flatMap(({ entry, startDate }) => {
    const { summary = '', status, start, end } = entry as CalendarEntry & { end?: Date };
    if (status === 'CANCELLED' || (only && !only.test(summary))) return [];
    const length = start && end ? end.getTime() - start.getTime() : 0;
    const timed = length > 0 && length < 86400000;
    const endDate = new Date(startDate.getTime() + length);
    return {
      truckName: summary,
      date: getDateStringEastern(startDate),
      start: timed ? EASTERN_CLOCK.format(startDate) : null,
      end: timed ? EASTERN_CLOCK.format(endDate) : null,
    };
  });
}

export function googleCalendar(id: string, only?: RegExp): Reader {
  const url = `https://calendar.google.com/calendar/ical/${encodeURIComponent(id)}/public/basic.ics`;
  return async (range) => readIcs(await get(url, range.signal), range, only);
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
      const body = await get(`${site}/wp-json/tribe/events/v1/events?${query}`, signal);
      const data = JSON.parse(body) as TribePage;
      stops.push(...readTribe(data, except));
      pages = data.total_pages;
      if (pages > 12) throw new Error(`Unexpectedly long calendar: ${pages} pages`);
    }
    return stops;
  };
}

// ---------------------------------------------------------------------------
// Elfsight (Hi-Wire's widgets, each a window onto a private Google Calendar)
// ---------------------------------------------------------------------------

interface ElfsightBoot {
  data?: {
    widgets?: Record<
      string,
      {
        data?: {
          public_widget_token?: string;
          settings?: { integrationGoogleCalendar?: { source?: string } };
        };
      }
    >;
  };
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
  const clock = (time: ElfsightTime | null) =>
    time?.dateTime ? EASTERN_CLOCK.format(new Date(time.dateTime)) : null;
  return events.payload.map(({ name, start, end }) => ({
    truckName: name,
    date: start.dateTime ? getDateStringEastern(new Date(start.dateTime)) : (start.date ?? ''),
    start: clock(start),
    end: clock(end),
  }));
}

/**
 * Two requests: the widget's settings, which hold a short-lived token, then its calendar. The
 * events in the settings themselves are Elfsight's demo ones.
 */
export function elfsight(widget: string, page: string): Reader {
  return async ({ today, until, signal }) => {
    const settings = new URLSearchParams({ page, w: widget });
    const boot = JSON.parse(
      await get(`https://core.service.elfsight.com/p/boot/?${settings}`, signal)
    ) as ElfsightBoot;
    const data = boot.data?.widgets?.[widget]?.data;
    const source = data?.settings?.integrationGoogleCalendar?.source;
    if (!data?.public_widget_token || !source) throw new Error('Widget has no calendar behind it');
    const query = new URLSearchParams({
      source,
      from: parseAsEastern(today, '00:00:00').toISOString(),
      to: parseAsEastern(addDays(until, 1), '00:00:00').toISOString(),
      timeZone: 'America/New_York',
      'widget-token': data.public_widget_token,
    });
    const events = await get(
      `https://widget-data.service.elfsight.com/api/events?${query}`,
      signal
    );
    return readElfsight(JSON.parse(events) as ElfsightEvents);
  };
}
