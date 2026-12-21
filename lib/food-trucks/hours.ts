import { getDateStringEastern } from '@/lib/utils/timezone';
import type { OpenHours, UsualSpot } from './types';

/**
 * Date and opening-hours arithmetic for /food-trucks. No I/O, so the page can use it in the browser.
 * Dates are Eastern `YYYY-MM-DD`, times Eastern `HH:MM`, both compared as strings. A close at or
 * before its open is the next morning's ("17:00" to "01:00"; "00:00" to "00:00" is all day).
 */

/** An Eastern wall-clock moment */
export interface EasternNow {
  date: string;
  time: string;
}

const EASTERN_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function easternNow(at: Date = new Date()): EasternNow {
  return { date: getDateStringEastern(at), time: EASTERN_TIME.format(at) };
}

/** `date` plus `days` (can be negative). Done in UTC, where every day has 24 hours. */
export function addDays(date: string, days: number): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

/** 0 (Sunday) to 6 */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** The periods that begin on `date`, earliest first. Empty when it's closed or publishes no hours. */
export function hoursOn(hours: OpenHours[], date: string): OpenHours[] {
  const day = weekdayOf(date);
  return hours
    .filter((period) => period.day === day)
    .sort((a, b) => a.open.localeCompare(b.open) || a.close.localeCompare(b.close));
}

/** The usual spot's periods on `date`, none while it's closed for a break */
export function spotHoursOn({ hours, closed = [] }: UsualSpot, date: string): OpenHours[] {
  return closed.some(({ from, to }) => date >= from && date <= to) ? [] : hoursOn(hours, date);
}

/** While the usual spot is closed for a break, the day it opens again; null when it isn't on one */
export function reopensOn(spot: UsualSpot, today: string): string | null {
  const running = spot.closed?.find(({ from, to }) => today >= from && today <= to);
  if (!running) return null;
  const after = Array.from({ length: 7 }, (_, index) => addDays(running.to, index + 1));
  return after.find((date) => spotHoursOn(spot, date).length > 0) ?? after[0];
}

/** Days when posted weekly hours often don't hold */
export function isHoliday(date: string): boolean {
  if (['12-24', '12-25', '12-31', '01-01', '07-04'].includes(date.slice(5))) return true;
  // Thanksgiving: November's fourth Thursday
  const day = Number(date.slice(8));
  return date.slice(5, 7) === '11' && weekdayOf(date) === 4 && day > 21 && day <= 28;
}

/** Is a period that begins on `date` running at `now`? */
function isRunning(date: string, open: string, close: string, now: EasternNow): boolean {
  if (close > open) return now.date === date && now.time >= open && now.time < close;
  return (
    (now.date === date && now.time >= open) || (now.date === addDays(date, 1) && now.time < close)
  );
}

/** Open at `now`, counting a period that began yesterday and runs past midnight. */
export function isOpenNow(hours: OpenHours[], now: EasternNow): boolean {
  return [now.date, addDays(now.date, -1)].some((date) =>
    hoursOn(hours, date).some(({ open, close }) => isRunning(date, open, close, now))
  );
}

/** Whether a dated stop is on at `now`. False when its start or end isn't known. */
export function isStopOpenNow(
  stop: { date: string; start: string | null; end: string | null },
  now: EasternNow
): boolean {
  if (!stop.start || !stop.end) return false;
  return isRunning(stop.date, stop.start, stop.end, now);
}
