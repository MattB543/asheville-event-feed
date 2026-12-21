/** What the schedule readers share: dates, times, names and places as people write them. */

import { decodeHtmlEntities } from '@/lib/utils/parsers';
import { FOOD_TRUCK_PLACES } from '../directory';
import { easternNow, weekdayOf } from '../hours';
import { placeMatcher } from '../match';
import type { StopSource } from '../types';

export type ReadRange = Parameters<StopSource['read']>[0];

/** The text of a piece of HTML, one string per visual line. */
export function htmlLines(html: string): string[] {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/\s+/g, ' ')
    .split(/<\/?(?:br|p|div|li|tr|td|h\d)\b[^>]*>/i)
    .map(decodeHtmlEntities)
    .filter(Boolean);
}

// Dates ---------------------------------------------------------------------------------------

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Matches a weekday's full name, as a regex source */
export const WEEKDAY = `(?:${WEEKDAYS.join('|')})`;

/** 0 (Sunday) to 6 from "Friday", "FRI" or "Fri."; -1 when it isn't a weekday. */
export function weekdayNumber(name: string): number {
  const start = name.trim().slice(0, 3).toLowerCase();
  return start.length < 3 ? -1 : WEEKDAYS.findIndex((weekday) => weekday.startsWith(start));
}

/** 1 to 12 from "December", "Dec" or "Dec."; 0 when it isn't a month. */
export function monthNumber(name: string): number {
  return MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
}

/** Whether it is a day that exists: "2026-02-30" isn't. */
export function isRealDate(date: string): boolean {
  const time = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date) : NaN;
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(date);
}

/** `YYYY-MM-DD`, or null for a day that doesn't exist (Feb 30). */
export function isoDate(year: number, month: number, day: number): string | null {
  const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isRealDate(date) ? date : null;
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
  if (!date || (weekday && weekdayOf(date) !== weekdayNumber(weekday))) return null;
  return date;
}

// Times ---------------------------------------------------------------------------------------

/** Two instants as an Eastern date and times. An end that isn't after the start is no end. */
export function easternTimes(
  start: Date,
  end?: Date | null
): { date: string; start: string; end: string | null } {
  const { date, time } = easternNow(start);
  return { date, start: time, end: end && end > start ? easternNow(end).time : null };
}

/** The time when it is a real `HH:MM`, else null */
export const clockTime = (value: string | null) =>
  value && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : null;

const HOUR = String.raw`(?<![\d:/])(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*`;
const HALF = String.raw`([ap])\.?m\b`;
const TIME = new RegExp(`^\\s*${HOUR}${HALF}\\.?\\s*$`, 'i');
const RANGE = new RegExp(`${HOUR}(?:${HALF}\\.?)?\\s*(?:[–—-]|to)\\s*${HOUR}${HALF}`, 'i');

/**
 * "4:30–8:30 PM", "11-2pm", "9am to 12pm" as `HH:MM`s, wherever they are in the text. A text that
 * is one time and nothing else ("4 PM") is a start.
 */
export function timeRange(text: string): { start: string | null; end: string | null } {
  const clock = (hour: string, minute = '00', half: string) =>
    `${String((Number(hour) % 12) + (half.toLowerCase() === 'p' ? 12 : 0)).padStart(2, '0')}:${minute}`;
  const range = RANGE.exec(text);
  if (!range) {
    const time = TIME.exec(text);
    return { start: time && clock(time[1], time[2], time[3]), end: null };
  }
  const [, h1, m1, half1, h2, m2, half2] = range;
  const end = clock(h2, m2, half2);
  let start = clock(h1, m1, half1 ?? half2);
  // "11-2pm" opens at 11 in the morning
  if (!half1 && start >= end) start = clock(h1, m1, half2.toLowerCase() === 'p' ? 'a' : 'p');
  return { start, end };
}

// Names and places ----------------------------------------------------------------------------

/** Says a stop is for invited people only, in a title or in its notes */
const PRIVATE = String.raw`private|weddings?|rehearsal|birthday|corporate|residence|invitation|(?:staff|employees?|residents?|members?|guests?|invite)[- ]only|not (?:open to the )?public`;

/** Private jobs, workplaces and schools (their own people only), days off, errands */
const NOT_PUBLIC = new RegExp(
  String.raw`^off\b|\b(?:middle|primary|family)$|\b(?:${[
    PRIVATE,
    'reception|shower|party of \\d+|potluck|reunion|offices?|staff|employees?|night shift|member stay|meeting',
    'school|elementary|academy|hospital|health(?:care)?|medical|surgery|department of|dss',
    'closed|closing|cancel+ed|postponed|blocked|unavailable|reserve[sd]|tb[ad]',
    'day off|vacation|no (?:food )?(?:trucks?|service)|maint(?:enance)?|repairs?|inspection',
    'oil change|errands?|personal|doctor|dentist|appointment|blood ?work|baby|b\\w*sit',
  ].join('|')})\b`,
  'i'
);

// What's left of a slot nobody is booked for, or one that only names a cuisine
const UNNAMED = /^(?:(?:t\.?b\.?[ad]|to be|none|coming soon)\b.*|open|indian|mexican|pizza|bbq)?$/i;

/**
 * The truck's name out of a venue's entry ("Food Truck:  Let's Cook", "Mëhfil – Food Truck",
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

/** Whether where a truck says it will be is open to anyone. "Catering" can be in a truck's own name. */
export function isPublicStop(text: string): boolean {
  return text.trim() !== '' && !NOT_PUBLIC.test(text.trim()) && !/\bcater(?:ing|ed)?\b/i.test(text);
}

const findPlace = placeMatcher(FOOD_TRUCK_PLACES);
export const isKnownPlace = (name: string) => findPlace({ name }) !== null;

const STREET =
  'st|street|ave|avenue|rd|road|dr|drive|ln|lane|wa?y|ct|court|cir|circle|blvd|hwy|trl|trail|pl|loop';
/** "42 Market St" and "42 Dogwood Ln, Asheville", but not "5 Points Flea Market" */
const STREET_ADDRESS = new RegExp(String.raw`^\d+\w?\s.*(?:,|\b(?:${STREET})\b)`, 'i');

const DRINKS =
  'brew\\w*|beer|beverage|cider\\w*|tap ?room|tavern|pub|winery|vineyards?|distiller\\w*';
const DRINKS_PLACE = new RegExp(`\\b(?:${DRINKS})\\b`, 'i');
/** Words that say a name is somewhere the public goes, unless they name a street */
const PUBLIC_PLACE = new RegExp(
  String.raw`\b(?:${DRINKS}|bar|taqueria|cafe|creamery|grocery|nursery|market|mall|fair|block party|fest\w*|concert|yards|park|farms?|orchard|music|theat(?:er|re)|arcade|foundation|apartments|apts?|store|station|center|hall)\b(?!\s+(?:${STREET})\b)`,
  'i'
);

/**
 * Whether a stop on a schedule a truck writes for its customers is public. An unknown name with a
 * street address may be someone's home, so its words have to say it isn't.
 */
export function isPublicPlace(name: string, address = ''): boolean {
  if (!isPublicStop(name)) return false;
  if (isKnownPlace(name) || isKnownPlace(address)) return true;
  return !STREET_ADDRESS.test(name) && (PUBLIC_PLACE.test(name) || !/^\s*\d/.test(address));
}

/**
 * Where an entry of a truck's own calendar is: "Highland Brewing", "Orange Peel - Josh Ritter",
 * "Farmers Market @ 216 Whitson Ave". Null unless it's a place we know or its words say the public
 * goes there: these calendars hold private jobs at homes and offices too, and errands.
 */
export function publicPlace(
  title: string,
  location = '',
  notes = ''
): { placeName: string; address?: string } | null {
  const where = /^https?:/.test(location) ? '' : location.replace(/, (?:USA|United States)$/, '');
  // Google writes a place it knows as "Woodfin Tavern, 235 Weaverville Rd Ste E, Woodfin, NC"
  const [, venue = '', street] = /^([^,\d][^,]*)(?:, (\d.*))?/.exec(where) ?? [];
  if (!isPublicStop(title) || (venue && !isPublicStop(venue))) return null;
  if (new RegExp(`\\b(?:${PRIVATE}|cater(?:ing|ed))\\b`, 'i').test(notes)) return null;

  const { name, address: inTitle } = splitNameAndAddress(title);
  const address = (street ?? where) || inTitle;
  const parts = name.split(/\s*@\s*|\s+[-–]\s+|:\s+/);
  const known = [title, name, ...parts, venue, where].find(isKnownPlace);
  if (known) return { placeName: known, address };
  // The title's words can be an event at the place, the location's only the place itself
  const isPublic = PUBLIC_PLACE.test(name) && !STREET_ADDRESS.test(name);
  if (street && (isPublic || DRINKS_PLACE.test(venue))) return { placeName: venue, address };
  return isPublic ? { placeName: name.split(/\s*@\s*/).pop()!, address } : null;
}

/** "Whistle Hop Brewing - 1288 Charlotte Hwy Fairview, NC 28730" as its name and its address */
export function splitNameAndAddress(text: string): { name: string; address?: string } {
  const plain = text
    .replace(/\b(?:from\s+)?\d{1,2}(?::\d{2})?\s*(?:to|-)\s*\d{1,2}(?::\d{2})?\s*[ap]m\b/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const match = /^(.*?)[\s,|(@–-]*(\b\d{1,5}\s+(?!\d).*)$/.exec(plain);
  // Only a street, or what's in brackets: "5 Points Flea Market" is all name
  if (!match || !(STREET_ADDRESS.test(match[2]) || match[2].includes(')'))) return { name: plain };
  const address = match[2].replace(/[\s,)]+$/, '');
  return { name: match[1].trim() || address, address };
}
