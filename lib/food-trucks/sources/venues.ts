/**
 * Every venue that publishes which food truck is there on which day.
 *
 * Add one with an entry in VENUES: a reader from calendarFeeds.ts when it has a real calendar, a
 * parser in venuePages.ts when it has only a page. Its place goes in data/food-trucks/places.json.
 *
 * Checked in December 2026 and left out, because no dated list names the trucks:
 * - Trailside (its calendar stopped listing trucks in May 2026)
 * - 185 King Street ("a rotating Indian Food Truck" on Mondays)
 * - Village Food Truck Park, RAD Brewing, Wagbar, Homeplace (social media only)
 * - Wedge, Oskar Blues (one resident truck: a usual spot, not a schedule)
 */

import type { RawStop, StopSource } from '../types';
import { elfsight, get, googleCalendar, tribe, type Reader } from './calendarFeeds';
import {
  findTurguaPosts,
  readBurningBlush,
  readDiatribe,
  readHaywoodCollege,
  readLookout,
  readNewBelgium,
  readSideways,
  readSouthernAppalachian,
  readTurguaPost,
  readWhistleHop,
} from './venuePages';
import { cleanTruckName } from './venueText';

interface Venue {
  /** Also its place's key in places.json. Stored on every row: never change one. */
  key: string;
  name: string;
  pageUrl: string;
  /** False when the calendar holds other things too, so only trucks we know may be shown */
  trusted?: false;
  read: Reader;
}

/** A schedule that is one page (or file). */
function page(url: string, parse: (body: string, today: string) => RawStop[]): Reader {
  return async ({ today, signal }) => parse(await get(url, signal), today);
}

const readTurgua: Reader = async ({ today, signal }) => {
  const list = 'https://turguabrewing.com/events/?fwp_event_type=food-trucks';
  const stops: RawStop[] = [];
  for (const url of findTurguaPosts(await get(list, signal))) {
    stops.push(...readTurguaPost(await get(url, signal), url, today));
  }
  return stops;
};

const readSouthernAppalachianMonths: Reader = async ({ today, until, signal }) => {
  const stops: RawStop[] = [];
  let [year, month] = today.split('-').map(Number);
  for (;;) {
    const shown = `${year}-${String(month).padStart(2, '0')}`;
    if (shown > until.slice(0, 7)) return stops;
    const html = await get(`https://www.sabrewery.com/events/month/?eventDate=${shown}`, signal);
    stops.push(...readSouthernAppalachian(html, shown));
    [year, month] = month === 12 ? [year + 1, 1] : [year, month + 1];
  }
};

const VENUES: Venue[] = [
  {
    key: 'highland-brewing',
    name: 'Highland Brewing',
    pageUrl: 'https://highlandbrewing.com/food-trucks/',
    // A bakery it lists under food trucks
    read: tribe('https://highlandbrewing.com', /3 eggs cakery/i),
  },
  {
    key: 'new-belgium',
    name: 'New Belgium Brewing',
    pageUrl: 'https://www.newbelgium.com/visit/asheville/',
    read: page('https://www.newbelgium.com/visit/asheville/', readNewBelgium),
  },
  {
    key: 'hi-wire-rad',
    name: 'Hi-Wire RAD Beer Garden',
    pageUrl: 'https://hiwirebrewing.com/rad-beer-garden-asheville/',
    read: elfsight(
      '6f3639ab-3dcb-4585-8de6-fb5e2a62f62b',
      'https://hiwirebrewing.com/rad-beer-garden-asheville/'
    ),
  },
  {
    key: 'hi-wire-biltmore-village',
    name: 'Hi-Wire Biltmore Village',
    pageUrl: 'https://hiwirebrewing.com/biltmore-village/',
    read: elfsight(
      'dd2ce23c-32e2-434f-9715-81c24b30a1ed',
      'https://hiwirebrewing.com/biltmore-village/'
    ),
  },
  {
    key: 'blue-ridge-beer-garden',
    name: 'Blue Ridge Beer Garden',
    pageUrl:
      'https://www.blueridgebeergarden.com/hendersonville-blue-ridge-beer-garden-food-truck-schedule',
    // Personal reminders are in this calendar too
    trusted: false,
    read: googleCalendar('c_eir96e9aqvapdorbicul8ojgc8@group.calendar.google.com'),
  },
  {
    key: 'dry-falls',
    name: 'Dry Falls Brewing',
    pageUrl: 'https://www.dryfallsbrewing.com/#events',
    read: googleCalendar(
      '055caf729cd77abfaec26f69603e9c155a7f7c8c4f745d0e9016fd84c7d39ff5@group.calendar.google.com',
      /^\s*food truck\s*:/i
    ),
  },
  {
    key: 'whistle-hop',
    name: 'Whistle Hop Brewing',
    pageUrl: 'https://whistlehop.com/events.html',
    read: page('https://whistlehop.com/data/events.json', readWhistleHop),
  },
  {
    key: 'southern-appalachian',
    name: 'Southern Appalachian Brewery',
    pageUrl: 'https://www.sabrewery.com/events/month/',
    read: readSouthernAppalachianMonths,
  },
  {
    key: 'souther-williams',
    name: 'Souther Williams Vineyard',
    pageUrl: 'https://southerwilliams.com/events/',
    read: tribe('https://southerwilliams.com'),
  },
  {
    key: 'turgua',
    name: 'Turgua Brewing',
    pageUrl: 'https://turguabrewing.com/events/?fwp_event_type=food-trucks',
    read: readTurgua,
  },
  {
    key: 'sideways',
    name: 'Sideways Farm & Brewery',
    pageUrl: 'https://www.sidewaysfarm.com/events',
    read: page('https://www.sidewaysfarm.com/events', readSideways),
  },
  {
    key: 'lookout',
    name: 'Lookout Brewing',
    pageUrl: 'https://lookoutbrewing.com/events',
    // Trucks are picked out by their descriptions
    trusted: false,
    read: page('https://lookoutbrewing.com/events', readLookout),
  },
  {
    key: 'burning-blush',
    name: 'Burning Blush Brewery',
    pageUrl: 'https://burningblush.com/',
    read: page('https://burningblush.com/', readBurningBlush),
  },
  {
    key: 'diatribe',
    name: 'Diatribe Brewing',
    pageUrl: 'https://diatribebrewing.com/index.php',
    // Trucks are told from the other events by how the page formats them
    trusted: false,
    read: page('https://diatribebrewing.com/index.php', readDiatribe),
  },
  {
    key: 'haywood-community-college',
    name: 'Haywood Community College',
    pageUrl: 'https://www.haywood.edu/student-life/index.php',
    read: page('https://www.haywood.edu/student-life/index.php', readHaywoodCollege),
  },
];

/** The stops worth keeping: a named, public truck, a date in range, each truck once a day. */
export function publicStops(raw: RawStop[], today: string, until: string): RawStop[] {
  const stops = new Map<string, RawStop>();
  for (const stop of raw) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(stop.date)) throw new Error(`Unreadable date "${stop.date}"`);
    const truckName = cleanTruckName(stop.truckName);
    if (!truckName || stop.date < today || stop.date > until) continue;
    const id = `${stop.date} ${truckName.toLowerCase()}`;
    if (stops.get(id)?.start) continue;
    stops.set(id, { ...stop, truckName });
  }
  return [...stops.values()].sort((a, b) =>
    `${a.date} ${a.start ?? ''}`.localeCompare(`${b.date} ${b.start ?? ''}`)
  );
}

export const VENUE_SOURCES: StopSource[] = VENUES.map((venue) => ({
  key: venue.key,
  name: venue.name,
  pageUrl: venue.pageUrl,
  placeKey: venue.key,
  trusted: venue.trusted ?? true,
  read: async (range) => publicStops(await venue.read(range), range.today, range.until),
}));
