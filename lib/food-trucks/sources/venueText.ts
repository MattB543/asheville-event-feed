/** What the venue schedule readers share: truck names, dates and times as venues write them. */

import { decodeHtmlEntities } from '@/lib/utils/parsers';

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Matches a weekday's full name, as a regex source */
export const WEEKDAY = `(?:${WEEKDAYS.join('|')})`;

// Entries that aren't a truck anyone can visit: closures, cancellations, private and personal ones
const NOT_PUBLIC =
  /\b(?:closed|closing|cancel+ed|postponed|private|weddings?|birthday|party of \d+|potluck|baby|b\w*sit|staff|member stay|no (?:food )?trucks?|day off)\b/i;

// What's left of a slot nobody is booked for, or one that only names a cuisine
const UNNAMED =
  /^(?:t\.?b\.?[ad]\.?|to be announced|coming soon|open|none|indian|mexican|pizza|bbq)?$/i;

/**
 * The truck's name out of a calendar title ("Food Truck:  Let's Cook", "Mëhfil – Food Truck",
 * "Munchy's Food Truck"), or null when the entry names no public truck.
 */
export function cleanTruckName(title: string): string | null {
  const text = decodeHtmlEntities(title);
  if (NOT_PUBLIC.test(text)) return null;
  const name = text
    .replace(/^food\s?trucks?\s*(?:[:–—-]\s*|$)/i, '')
    .replace(/\s*[:–—-]?\s*\bfood\s?trucks?\s*$/i, '')
    .replace(/^[\s*:–—-]+|[\s*:,–—-]+$/g, '');
  return UNNAMED.test(name) ? null : name;
}

/** The text of a piece of HTML, one string per visual line. */
export function htmlLines(html: string): string[] {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/\s+/g, ' ')
    .split(/<\/?(?:br|p|div|li|tr|td|h\d)\b[^>]*>/i)
    .map(decodeHtmlEntities)
    .filter(Boolean);
}

/** "2026-12-21" plus days. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
}

/** 0 (Sunday) to 6. */
export function weekdayNumber(name: string): number {
  return WEEKDAYS.indexOf(name.toLowerCase());
}

/** 1 to 12 from "December", "Dec" or "Dec."; 0 when it isn't a month. */
export function monthNumber(name: string): number {
  return MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
}

/** `YYYY-MM-DD`, or null for a day that doesn't exist (Feb 30). */
export function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * A date written without its year: the one nearest to today. Null when the weekday printed beside
 * it is a different day, since then one of the two is a typo.
 */
export function nearestDate(
  month: number,
  day: number,
  today: string,
  weekday?: string
): string | null {
  const year = Number(today.slice(0, 4));
  const distance = (date: string) => Math.abs(Date.parse(date) - Date.parse(today));
  const [date] = [year - 1, year, year + 1]
    .map((y) => isoDate(y, month, day))
    .filter((d) => d !== null)
    .sort((a, b) => distance(a) - distance(b));
  if (!date) return null;
  if (weekday && new Date(date).getUTCDay() !== weekdayNumber(weekday)) return null;
  return date;
}

const RANGE =
  /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:[–—-]|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i;

/** "4:30–8:30 PM", "11-2pm", "9am to 12pm" as `HH:MM`s; nulls when the text has no such range. */
export function timeRange(text: string): { start: string | null; end: string | null } {
  const match = text.match(RANGE);
  if (!match) return { start: null, end: null };
  const [, h1, m1 = '00', half1, h2, m2 = '00', half2] = match;
  const minutes = (hour: string, minute: string, half: string) =>
    ((Number(hour) % 12) + (half.toLowerCase() === 'pm' ? 12 : 0)) * 60 + Number(minute);
  const clock = (total: number) =>
    `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  const end = minutes(h2, m2, half2);
  let start = minutes(h1, m1, half1 ?? half2);
  // "11-2pm" opens at 11 in the morning
  if (!half1 && start >= end) start = (start + 720) % 1440;
  return { start: clock(start), end: clock(end) };
}
