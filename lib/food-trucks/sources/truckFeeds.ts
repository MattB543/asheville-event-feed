/** Trucks whose own site has a calendar code can read. `trucks.ts` adds the truck's name. */

import { stripHtml } from '@/lib/utils/parsers';
import type { RawStop } from '../types';
import { readSpotHopper, type ElfsightWidget, type IcsEntry } from './calendarFeeds';
import {
  easternTimes,
  isPublicPlace,
  isPublicStop,
  monthNumber,
  nearestDate,
  publicPlace,
  timeRange,
} from './parse';

export type TruckStop = Omit<RawStop, 'truckName'>;

/** Google Calendar */
export function readTruckCalendar(entries: IcsEntry[]): TruckStop[] {
  return entries.flatMap(({ title, location, description, date, start, end }) => {
    const place = publicPlace(title, location, description);
    return place ? [{ date, start, end, ...place }] : [];
  });
}

// Elfsight event calendar ---------------------------------------------------------------------

interface ElfsightEvent {
  name: string;
  start: { date: string; time?: string | null };
  end?: { time?: string | null } | null;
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
export function readElfsightEvents({ settings }: ElfsightWidget): TruckStop[] {
  if (!Array.isArray(settings?.events)) throw new Error('The calendar widget has changed');
  return (settings.events as ElfsightEvent[]).flatMap((event) => {
    const place = publicPlace(event.name);
    if (!place) return [];
    return {
      date: event.start.date,
      start: (!event.isAllDay && event.start.time) || null,
      end: (!event.isAllDay && event.end?.time) || null,
      placeName: calmCapitals(place.placeName),
      address: place.address,
    };
  });
}

/** SpotHopper: weekly nights, "Wagbar Pizza Nights", among the holiday promos it adds by itself */
export function readTruckNights(html: string): TruckStop[] {
  return readSpotHopper(html).flatMap(({ title, date, start, end }) => {
    const place = publicPlace(title.replace(/\s+(?:pizza\s+)?nights?$/i, ''));
    return place ? [{ date, start, end, ...place }] : [];
  });
}

// GoDaddy calendar ----------------------------------------------------------------------------

interface GoDaddyEvent {
  title: string;
  location?: string;
  start: string;
  end?: string;
  allDay?: boolean;
}

export function readGoDaddy(json: string): TruckStop[] {
  const { events } = JSON.parse(json) as { events?: GoDaddyEvent[] };
  if (!Array.isArray(events)) throw new Error('The calendar has changed');
  return events.flatMap(({ title, location, start, end, allDay }) => {
    const place = !allDay && publicPlace(stripHtml(title), location);
    return place
      ? [{ ...easternTimes(new Date(start), end ? new Date(end) : null), ...place }]
      : [];
  });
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

export function readSquarespace(json: string, pageUrl: string): TruckStop[] {
  const { upcoming } = JSON.parse(json) as { upcoming?: SquarespaceEvent[] };
  if (!Array.isArray(upcoming)) throw new Error('The events page has changed');
  return upcoming.flatMap((event) => {
    const title = stripHtml(event.title);
    const { addressTitle, addressLine1, addressLine2, markerLat, markerLng } = event.location ?? {};
    const placeName = addressTitle?.trim() || title.split('@').pop()!.trim();
    if (!isPublicStop(title) || !isPublicPlace(placeName, addressLine1)) return [];
    return {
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
    };
  });
}

// Munchy's own schedule page ------------------------------------------------------------------

export function readMunchys(html: string, today: string): TruckStop[] {
  if (!/days are shown/i.test(html)) throw new Error('The schedule page has changed');
  const items = [...html.matchAll(/<article class="event">([\s\S]*?)<\/article>/g)];
  if (items.length === 0 && /\d [ap]m/i.test(html)) throw new Error('No stops could be read');
  return items.flatMap(([, item]) => {
    const day = /class="date">(\w+), (\w+) (\d{1,2})</.exec(item);
    const date = day && nearestDate(monthNumber(day[2]), Number(day[3]), today, day[1]);
    if (!date) throw new Error('An unreadable date on the schedule page');
    const placeName = stripHtml(/<strong>([\s\S]*?)<\/strong>/.exec(item)?.[1] ?? '');
    const [time = '', address = ''] = [...item.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((match) =>
      stripHtml(match[1])
    );
    if (!isPublicPlace(placeName, address)) return [];
    return {
      date,
      ...timeRange(time),
      placeName,
      address: address.replace(/, USA$/, '') || undefined,
    };
  });
}
