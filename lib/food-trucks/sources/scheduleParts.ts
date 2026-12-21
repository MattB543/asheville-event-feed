/** Small pieces the truck schedule readers share: dates, times, places, and what not to list. */

import { decodeHtmlEntities, stripHtml } from '@/lib/utils/parsers';
import { getDateStringEastern } from '@/lib/utils/timezone';

export interface ReadRange {
  today: string;
  until: string;
  signal: AbortSignal;
}

const DAY_MS = 86_400_000;
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Whether it is a day that exists: '2026-02-30' isn't */
export function isRealDate(date: string): boolean {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  return !!parsed && !isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
}

/** Whether a real date falls on the weekday a schedule printed ("Fri", "FRIDAY") */
export function isWeekday(date: string, weekday: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return weekday.trim().toLowerCase().startsWith(WEEKDAYS[day]);
}

/**
 * The date of a "Mon, December 21" printed without its year: the one within 200 days of today.
 * Throws when it doesn't exist or isn't on that weekday, since then the page isn't what we think.
 */
export function dateWithoutYear(
  weekday: string,
  month: string,
  day: number,
  today: string
): string {
  const monthNumber = MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1;
  const thisYear = Number(today.slice(0, 4));
  for (const year of [thisYear, thisYear + 1, thisYear - 1]) {
    const date = `${year}-${String(monthNumber).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (!isRealDate(date) || Math.abs(Date.parse(date) - Date.parse(today)) > 200 * DAY_MS)
      continue;
    if (isWeekday(date, weekday)) return date;
  }
  throw new Error(`"${weekday}, ${month} ${day}" is not a date near ${today}`);
}

/** "3:30 PM" or "4pm" as '15:30', '16:00'; null for anything else */
export function clock(text: string): string | null {
  const match = /^\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?\s*$/i.exec(text);
  if (!match || Number(match[1]) < 1 || Number(match[1]) > 12 || Number(match[2] ?? 0) > 59) {
    return null;
  }
  const hour = (Number(match[1]) % 12) + (match[3].toLowerCase() === 'p' ? 12 : 0);
  return `${String(hour).padStart(2, '0')}:${match[2] ?? '00'}`;
}

const EASTERN_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** An instant pair as Eastern date and times. An end that isn't after the start is no end. */
export function easternTimes(
  start: Date,
  end: Date | null
): { date: string; start: string; end: string | null } {
  return {
    date: getDateStringEastern(start),
    start: EASTERN_CLOCK.format(start),
    end: end && end > start ? EASTERN_CLOCK.format(end) : null,
  };
}

export function cleanText(html: string): string {
  return decodeHtmlEntities(stripHtml(html)).replace(/\s+/g, ' ').trim();
}

/** Private bookings, workplaces and schools (their own people only), days off, personal errands */
const NOT_A_PUBLIC_STOP = new RegExp(
  [
    'private',
    'weddings?',
    'rehearsal',
    'birthday',
    'staff',
    'employees?',
    'night shift',
    'school',
    'elementary',
    '(?:middle|primary)$',
    'academy',
    'hospital',
    'medical',
    'surgery',
    'department of',
    'health department',
    'dss',
    'closed',
    'blocked',
    'maint(?:enance)?',
    'day off',
    'reserve[sd]',
    'no (?:truck|service)',
    'vacation',
    'cancell?ed',
    'postponed',
    'tb[ad]',
    'unavailable',
    'personal',
    'doctor',
    'dentist',
    'appointment',
    'blood ?work',
  ]
    .map((words) => `\\b${words}${words.endsWith('$') ? '' : '\\b'}`)
    .join('|') + '|^off\\b',
  'i'
);

export function isPublicStop(title: string): boolean {
  return title.trim() !== '' && !NOT_A_PUBLIC_STOP.test(title.trim());
}

const STREET = /^\d{1,5}\s+\S/;

/** "Whistle Hop Brewing - 1288 Charlotte Hwy Fairview, NC 28730" as its name and its address */
export function splitNameAndAddress(text: string): { placeName: string; address?: string } {
  const plain = text
    .replace(/\b(?:from\s+)?\d{1,2}(?::\d{2})?\s*(?:to|-)\s*\d{1,2}(?::\d{2})?\s*[ap]m\b/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const match = /^(.*?)[\s,|–-]*(\b\d{1,5}\s+(?!\d).*)$/.exec(plain);
  // Only a number and street that goes on to a town: "5 Points Flea Market" is all name
  if (!match || !/,/.test(match[2])) return { placeName: plain };
  const address = match[2].replace(/[\s,]+$/, '');
  return { placeName: match[1].trim() || address, address };
}

/** Words that say a calendar title is somewhere the public goes */
const PUBLIC_PLACE =
  /\b(?:brew\w*|beer|cider\w*|taproom|tavern|pub|bar|winery|vineyards?|distiller\w*|taqueria|cafe|market|fair|fest\w*|concert|yards|park|farms?|orchard|music|theat(?:er|re)|arcade|foundation|apartments|apts|store|center|hall)\b/i;

/**
 * Where a calendar entry is, from its title: "Highland Brewing", "Orange Peel - Josh Ritter",
 * "Farmers Market @ 216 Whitson Ave". Null when nothing says it is a place, because a truck's
 * own calendar holds errands too.
 */
export function placeFromTitle(
  title: string,
  location: string | undefined,
  isKnown: (name: string) => boolean
): { placeName: string; address?: string } | null {
  const parts = title.split(/\s*@\s*|\s+[-–]\s+|:\s+/).filter(Boolean);
  const known = [title, ...parts].find(isKnown);
  const where = location?.replace(/, (?:USA|United States)$/, '') || undefined;
  // Google writes a place it knows as "Woodfin Tavern, 235 Weaverville Rd Ste E, Woodfin, NC"
  const named = /^([^,\d][^,]*), (\d.*)$/.exec(where ?? '');
  const address = named ? named[2] : where;
  if (known) return { placeName: known, address };
  if (named) return { placeName: named[1], address };
  if (title.includes('@')) {
    const after = title.split('@').pop()!.trim();
    if (!STREET.test(after)) return { placeName: after, address };
    return { placeName: title.split('@')[0].trim(), address: address ?? after };
  }
  return address || PUBLIC_PLACE.test(title) ? { placeName: title, address } : null;
}
