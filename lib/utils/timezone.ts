/**
 * Eastern timezone helpers and timezone-aware date parsing utilities.
 */

/**
 * Get start of today (midnight) in Eastern timezone (America/New_York)
 * Returns a Date object that represents 00:00:00 Eastern time
 *
 * This works correctly regardless of server timezone (e.g., UTC on Vercel)
 */
export function getStartOfTodayEastern(): Date {
  const todayEastern = getTodayStringEastern(); // "2024-11-29" format
  return new Date(`${todayEastern}T00:00:00${getEasternOffsetAtMidnight(todayEastern)}`);
}

/**
 * The Eastern offset in effect at 00:00 on a YYYY-MM-DD date.
 *
 * Not the offset "now", and not the offset at noon: on the two DST days those differ from
 * midnight's (on the November switch, midnight is still EDT but the rest of the day is EST), which
 * shifted the day boundary by an hour. DST changes at 2 AM local, so 05:00Z - midnight EST, 1 AM
 * EDT - is always on midnight's side of the switch.
 */
function getEasternOffsetAtMidnight(dateStr: string): string {
  return getEasternOffset(new Date(`${dateStr}T05:00:00Z`));
}

/**
 * Get current date string in Eastern timezone (YYYY-MM-DD format)
 */
export function getTodayStringEastern(): string {
  return getDateStringEastern(new Date());
}

const EASTERN_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Get a date's calendar day in Eastern timezone (YYYY-MM-DD format)
 */
export function getDateStringEastern(date: Date): string {
  return EASTERN_DAY.format(date);
}

// Making a formatter is slow, and the email job asks for the same few hundreds of thousands of times
const formatters = new Map<string | undefined, Intl.DateTimeFormat>();

/**
 * Format a date for display in Eastern timezone
 */
export function formatDateEastern(date: Date, options?: Intl.DateTimeFormatOptions): string {
  const key = JSON.stringify(options);
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...options });
    formatters.set(key, formatter);
  }
  return formatter.format(date);
}

/**
 * Get the Eastern timezone offset string for a given date.
 * Accounts for Daylight Saving Time automatically.
 *
 * @param dateStr - Date string in YYYY-MM-DD format (or a Date object)
 * @returns Offset string like '-05:00' (EST) or '-04:00' (EDT)
 */
export function getEasternOffset(dateStr: string | Date): string {
  // Create a date at noon to avoid any edge cases at midnight
  const date = typeof dateStr === 'string' ? new Date(`${dateStr}T12:00:00`) : dateStr;

  const offsetPart = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    timeZoneName: 'shortOffset',
  })
    .formatToParts(date)
    .find((p) => p.type === 'timeZoneName')?.value;

  // EST = GMT-5, EDT = GMT-4
  return offsetPart?.includes('-4') ? '-04:00' : '-05:00';
}

/**
 * Parse a local date/time string as Eastern timezone.
 * Correctly handles DST for the given date.
 *
 * @param dateStr - Date string in YYYY-MM-DD format
 * @param timeStr - Time string in HH:MM:SS format (defaults to 19:00:00)
 * @returns Date object with correct UTC time
 */
export function parseAsEastern(dateStr: string, timeStr: string = '19:00:00'): Date {
  // The offset in force at noon is wrong before the 2 AM switch on DST days
  // (November's midnight came out as 1 AM), so re-take it at the first guess.
  const guess = new Date(`${dateStr}T${timeStr}${getEasternOffset(dateStr)}`);
  return new Date(`${dateStr}T${timeStr}${getEasternOffset(guess)}`);
}

/** Event forms submit Asheville wall time. Preserve offsets sent by API clients. */
export function parseSubmittedDate(raw: string): Date {
  const value = raw.trim();
  const local = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(:\d{2}(?:\.\d+)?)?)?$/.exec(value);
  if (!local) return new Date(value);
  const [, day, hm = '00:00', seconds = ':00'] = local;
  if (!Number.isFinite(Date.parse(day + 'T' + hm + seconds + 'Z'))) return new Date(NaN);
  const date = parseAsEastern(day, hm + seconds);
  if (!Number.isFinite(date.getTime())) return new Date(NaN);
  const clock = formatDateEastern(date, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return getDateStringEastern(date) === day && clock === hm ? date : new Date(NaN);
}

/** Calendar services expect the day after the last all-day date as an exclusive end. */
export function calendarDay(date: Date, next = false): string {
  const day = new Date(getDateStringEastern(date) + 'T00:00:00Z');
  if (next) day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10).replaceAll('-', '');
}

/**
 * Parse a local datetime string in a specific timezone and return a UTC Date.
 * Useful for APIs that provide local timestamps without timezone offsets.
 */
export function parseLocalDateInTimezone(localDateStr: string, timezone: string): Date {
  const match = localDateStr.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) {
    return new Date(localDateStr);
  }

  const [, year, month, day, hour, minute, second = '00'] = match;

  // Create a reference point at noon UTC on the target date
  const refUtc = new Date(
    Date.UTC(parseInt(year, 10), parseInt(month, 10) - 1, parseInt(day, 10), 12, 0, 0)
  );

  // Format this UTC time in the target timezone to see what local time it shows
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(refUtc);
  const getPart = (type: string) => parts.find((p) => p.type === type)?.value || '00';

  const localHour = parseInt(getPart('hour'), 10);
  const offsetHours = localHour - 12;

  return new Date(
    Date.UTC(
      parseInt(year, 10),
      parseInt(month, 10) - 1,
      parseInt(day, 10),
      parseInt(hour, 10) - offsetHours,
      parseInt(minute, 10),
      parseInt(second, 10)
    )
  );
}

/**
 * Get day boundaries (start and end) for a date in Eastern timezone
 * @param dateStr - Date string in YYYY-MM-DD format
 * @returns { start: Date, end: Date } representing 00:00:00 to 23:59:59.999 Eastern
 */
export function getDayBoundariesEastern(dateStr: string): { start: Date; end: Date } {
  // The two ends can have different offsets on a DST day; 23:59 is always after the 2 AM switch.
  const start = new Date(`${dateStr}T00:00:00${getEasternOffsetAtMidnight(dateStr)}`);
  const end = new Date(`${dateStr}T23:59:59.999${getEasternOffset(dateStr)}`);
  return { start, end };
}
