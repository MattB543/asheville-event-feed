/**
 * Shared iCal reading: every dated entry of a calendar, with recurring series expanded and each
 * series' cancelled dates (EXDATE) and moved dates (RECURRENCE-ID) applied.
 */

import * as ical from 'node-ical';
import { getDateStringEastern, parseAsEastern } from '@/lib/utils/timezone';

export interface CalendarEntry {
  type: string;
  uid?: string;
  summary?: string;
  description?: string;
  location?: string;
  url?: string | { val?: string };
  attach?: string | { val?: string };
  status?: string;
  start?: Date & { dateOnly?: boolean };
  recurrenceid?: Date;
  rrule?: { between: (after: Date, before: Date, inclusive?: boolean) => Date[] };
  exdate?: Record<string, Date>;
  recurrences?: Record<string, CalendarEntry>;
}

export interface CalendarOccurrence {
  entry: CalendarEntry;
  /** Stable across reschedules: the UID, plus the series' own date for one of a series */
  id: string;
  startDate: Date;
}

/** Eastern wall-clock time of an instant, as HH:MM:00. */
function easternTime(date: Date): string {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
  return `${time}:00`;
}

/**
 * When a moved date (a VEVENT with RECURRENCE-ID) comes before its series in the file, node-ical
 * starts the series from the moved copy and the series keeps whatever it doesn't set itself, so a
 * series with no LOCATION takes one from a single moved date. Putting moved copies last avoids it.
 */
function movedCopiesLast(ics: string): string {
  const blocks = ics.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g);
  if (!blocks) return ics;
  const isMoved = (block: string) => /^RECURRENCE-ID/m.test(block);
  const ordered = [...blocks.filter((b) => !isMoved(b)), ...blocks.filter(isMoved)];
  return `${ics.slice(0, ics.indexOf('BEGIN:VEVENT'))}${ordered.join('\r\n')}\r\nEND:VCALENDAR\r\n`;
}

/** Every timed entry starting between `now` and `horizon`. All-day entries are skipped. */
export async function expandCalendar(
  ics: string,
  now: Date,
  horizon: Date
): Promise<CalendarOccurrence[]> {
  if (!ics.includes('BEGIN:VCALENDAR') || !ics.includes('END:VCALENDAR')) {
    throw new Error('Calendar response is not a complete iCal feed');
  }
  const parsed = await ical.async.parseICS(movedCopiesLast(ics));
  const occurrences: CalendarOccurrence[] = [];
  const add = (entry: CalendarEntry, id: string, startDate: Date) => {
    if (startDate >= now && startDate <= horizon) occurrences.push({ entry, id, startDate });
  };

  for (const [key, value] of Object.entries(parsed)) {
    const entry = value as CalendarEntry;
    if (entry.type !== 'VEVENT' || !entry.start || entry.start.dateOnly) continue;
    // A one-off is identified by its UID and a date in a series by UID + the date the series
    // gives it, which a moved copy keeps. So a rescheduled event updates its row instead of
    // leaving the old date behind, and a date moved onto another one doesn't replace it.
    const uid = (entry.uid || key).replace(/@google\.com$/, '');
    const moved = Object.values(entry.recurrences ?? {}).filter(
      (copy): copy is CalendarEntry & { recurrenceid: Date } => copy.recurrenceid instanceof Date
    );

    if (entry.rrule) {
      // Dates this series skips: cancelled ones, and ones a moved copy replaces.
      const skipped = new Set(
        [...Object.values(entry.exdate ?? {}), ...moved.map((copy) => copy.recurrenceid)]
          .filter((d): d is Date => d instanceof Date)
          .map(getDateStringEastern)
      );
      const time = easternTime(entry.start);
      // Pad the search by a day and let add() apply the exact window. Depending on the version,
      // rrule returns each occurrence as its real instant or as its Eastern wall time written in
      // UTC; either way the Eastern calendar day is right for anything starting after 5am, and
      // the time of day comes from the series' own start so it holds across DST.
      const from = new Date(now.getTime() - 86400000);
      const to = new Date(horizon.getTime() + 86400000);
      for (const occurrence of entry.rrule.between(from, to, true)) {
        const day = getDateStringEastern(occurrence);
        if (!skipped.has(day)) add(entry, `${uid}-${day}`, parseAsEastern(day, time));
      }
    } else if (!entry.recurrenceid) {
      add(entry, uid, new Date(entry.start));
    }

    for (const copy of moved) {
      if (!copy.start || copy.start.dateOnly) continue;
      add(copy, `${uid}-${getDateStringEastern(copy.recurrenceid)}`, new Date(copy.start));
    }
  }

  return occurrences.sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
}
