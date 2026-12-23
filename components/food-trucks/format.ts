import { addDays } from '@/lib/food-trucks/hours';
import type { FoodTruck, OpenHours, TruckStop, UsualSpot } from '@/lib/food-trucks/types';

/** Dates, times and links as /food-trucks shows them. No I/O: the server and the browser both use it. */

const DAY = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'long',
  month: 'long',
  day: 'numeric',
});

/** '2026-12-26' -> { weekday: 'Saturday', monthDay: 'December 26' } */
export function dayParts(date: string): { weekday: string; monthDay: string } {
  const [weekday, monthDay] = DAY.format(new Date(`${date}T00:00:00Z`)).split(', ');
  return { weekday, monthDay };
}

/** '2026-12-26' -> 'Saturday, December 26' */
export function formatDay(date: string): string {
  const { weekday, monthDay } = dayParts(date);
  return `${weekday}, ${monthDay}`;
}

/** 'Today', 'Tomorrow' or 'Saturday, December 26'. Last night's, still on after midnight, is today's. */
export function dayName(date: string, today: string): string {
  if (date <= today) return 'Today';
  return date === addDays(today, 1) ? 'Tomorrow' : formatDay(date);
}

/** '16:30' -> ['4:30', 'PM'] */
function clock(time: string): [string, string] {
  const [hour, minute] = time.split(':').map(Number);
  const text = `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, '0')}` : ''}`;
  return [text, hour < 12 ? 'AM' : 'PM'];
}

export const formatTime = (time: string) => (time === '00:00' ? 'midnight' : clock(time).join(' '));

/** '4-8 PM', '11 AM-8 PM', 'From 4 PM', 'Until 8 PM'; null when neither time is known */
export function formatHours(start: string | null, end: string | null): string | null {
  if (!start) return end && `Until ${formatTime(end)}`;
  if (start === '00:00' && end === '00:00') return 'All day';
  if (!end || start === end) return `From ${formatTime(start)}`;
  const [startText, startHalf] = clock(start);
  const sameHalf = start !== '00:00' && end !== '00:00' && startHalf === clock(end)[1];
  return `${sameHalf && start < end ? startText : formatTime(start)}-${formatTime(end)}`;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const FROM_MONDAY = [1, 2, 3, 4, 5, 6, 0];

/** A week of hours with matching days run together: ['Tue-Sat, 11 AM-8 PM', 'Sun, 12-6 PM'] */
export function weekHours(hours: OpenHours[]): string[] {
  const runs: { first: number; last: number; text: string }[] = [];
  let previousDay = '';
  for (const day of FROM_MONDAY) {
    const text = hours
      .filter((period) => period.day === day)
      .sort((a, b) => a.open.localeCompare(b.open))
      .map((period) => formatHours(period.open, period.close))
      .join(' and ');
    if (text && text === previousDay) runs[runs.length - 1].last = day;
    else if (text) runs.push({ first: day, last: day, text });
    previousDay = text;
  }
  return runs.map(({ first, last, text }) => {
    if (first === 1 && last === 0) return `Every day, ${text}`;
    const days = first === last ? WEEKDAYS[first] : `${WEEKDAYS[first]}-${WEEKDAYS[last]}`;
    return `${days}, ${text}`;
  });
}

/** A place's town, unless it's Asheville (the site is about Asheville) or the name already says it */
export const otherTown = ({ name, town }: Pick<UsualSpot, 'name' | 'town'>): string | null =>
  town && town !== 'Asheville' && !name.includes(town) ? town : null;

/** Where a truck always parks: "Zip N Slip, Mars Hill". By address when the spot has only its name. */
export function usualPlace({ name, usualSpot: spot }: FoodTruck): string | null {
  if (!spot) return null;
  if (spot.name === name) return addressLine(spot) ?? name;
  return [spot.name, otherTown(spot)].filter(Boolean).join(', ');
}

/**
 * Google Maps directions: by address when there is one, then the exact point, then the name. Always
 * with the state, or Google can pick the same street somewhere else.
 */
export function directionsUrl(place: TruckStop['place'] | UsualSpot): string {
  let destination = place.address
    ? addressLine(place)!
    : [place.name, place.town].filter(Boolean).join(', ');
  if (!place.address && place.lat !== null && place.lng !== null) {
    destination = `${place.lat},${place.lng}`;
  } else if (!/, [A-Z]{2}\b/.test(destination)) destination += ', NC';
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
}

/** The address with its town, unless the address already names it */
export function addressLine(place: { address: string | null; town: string | null }): string | null {
  const { address, town } = place;
  if (!address) return town;
  return !town || address.toLowerCase().includes(`, ${town.toLowerCase()}`)
    ? address
    : `${address}, ${town}`;
}

/** Puts this page's params in the address bar without asking the server again; null removes one */
export function setUrlParams(changes: Record<string, string | null>) {
  const params = new URLSearchParams(window.location.search);
  for (const [name, value] of Object.entries(changes)) {
    if (value) params.set(name, value);
    else params.delete(name);
  }
  const query = params.toString();
  if (query === window.location.search.replace(/^\?/, '')) return;
  const { pathname, hash } = window.location;
  // With a null state Next takes the new URL on. Given its own state back it ignores the change, and
  // the next router.refresh() would restore the old URL.
  window.history.replaceState(null, '', `${pathname}${query && `?${query}`}${hash}`);
}
