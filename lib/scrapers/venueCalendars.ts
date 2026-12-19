/**
 * Venue calendars - one scraper for the many venues whose own site publishes a standard calendar
 *
 * Add a venue by adding a line to VENUES. Each entry is its own scraper in the scrape job
 * (`result.scrapers`), so one venue's outage or redesign shows up by name in `cron:health` and
 * never takes the others down. Four standard formats are read:
 *
 * - tribe:       The Events Calendar (WordPress) REST API
 * - squarespace: an events page's `?format=json`
 * - ical:        an .ics feed, recurring series expanded (icalendar.ts)
 * - jsonld:      schema.org Event blocks in the page
 *
 * plus `winedown`, a page with no feed behind it (its JSON-LD is a year out of date).
 *
 * Considered and left out: Asheville Yards (its page data holds only ice-rink sessions, which
 * Explore Asheville lists) and the Asheville Movement Collective dances at Evergreen (their
 * Meetup group has the same dances under other titles).
 */

import { type ScrapedEvent } from './types';
import { debugSave, fetchEventData } from './base';
import { expandCalendar } from './icalendar';
import { findJsonLdEvents } from './jsonld';
import { decodeHtmlEntities, formatPrice, stripHtml, tryExtractPrice } from '@/lib/utils/parsers';
import { getDateStringEastern, parseAsEastern } from '@/lib/utils/timezone';

type CalendarFormat = 'tribe' | 'squarespace' | 'ical' | 'jsonld' | 'winedown';

export interface VenueCalendar {
  name: string;
  /** Prefix of every sourceId. Never change one: it is part of the stored rows. */
  key: string;
  format: CalendarFormat;
  /** The site's origin for `tribe`, otherwise the page or feed to read */
  url: string;
  address: string;
  zip: string;
  /** Extra query for the `tribe` API, to pick one venue out of several */
  query?: string;
  /** Where each event says it happens, for a calendar that covers several places */
  useEventLocation?: boolean;
  /** The page to link for every event, made unique by a fragment, when they have none of their own */
  page?: string;
  /** Put before every title, for a calendar whose titles don't say what the event is */
  titlePrefix?: string;
  /** Description for entries that have none */
  about?: string;
  /** Keep only events whose title or a category matches (a calendar that is mostly not for us) */
  only?: RegExp;
}

export const VENUES: readonly VenueCalendar[] = [
  // The Events Calendar
  {
    name: 'Parker-Binns Vineyard',
    key: 'parkerbinns',
    format: 'tribe',
    url: 'https://www.parkerbinnsvineyard.com',
    address: '393 Lulu Ln, Mill Spring, NC',
    zip: '28756',
  },
  {
    name: 'Asheville Art Museum',
    key: 'artmuseum',
    format: 'tribe',
    url: 'https://www.ashevilleart.org',
    address: '2 S Pack Square, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Jewish Community Center',
    key: 'jcc',
    format: 'tribe',
    url: 'https://www.jcc-asheville.org',
    address: '236 Charlotte St, Asheville, NC',
    zip: '28801',
    // Mostly member programs and child care
    only: /music|concert|jazz|klezmer|\bband\b|danc/i,
  },
  {
    // Its weekly ecstatic dance is in the JCC's social hall
    name: 'Beat Church',
    key: 'beatchurch',
    format: 'tribe',
    url: 'https://beatchurchasheville.com',
    address: 'JCC, 236 Charlotte St, Asheville, NC',
    zip: '28801',
    // Its titles are only the night's DJ
    titlePrefix: 'Beat Church: ',
  },
  {
    name: 'Cedar Mountain Canteen',
    key: 'cedarmountain',
    format: 'tribe',
    url: 'https://cedarmountaincanteen.com',
    address: '10771 Greenville Hwy, Cedar Mountain, NC',
    zip: '28718',
  },
  {
    name: 'Big Pillow Brewing',
    key: 'bigpillow',
    format: 'tribe',
    url: 'https://bigpillowbrewing.com',
    address: '25 Andrews Ave N, Hot Springs, NC',
    zip: '28743',
  },
  {
    name: 'The Dugout Sports Bar & Taphouse',
    key: 'dugout',
    format: 'tribe',
    url: 'https://thedugoutnc.com',
    address: '430 N Main St, Hendersonville, NC',
    zip: '28792',
  },
  {
    name: 'Souther Williams Vineyard',
    key: 'southerwilliams',
    format: 'tribe',
    url: 'https://southerwilliams.com',
    address: '655 Hoopers Creek Rd, Fletcher, NC',
    zip: '28732',
  },
  {
    name: 'The Purple Onion',
    key: 'purpleonion',
    format: 'tribe',
    url: 'https://purpleonionsaluda.com',
    address: '16 E Main St, Saluda, NC',
    zip: '28773',
  },
  {
    name: 'Chimney Rock State Park',
    key: 'chimneyrock',
    format: 'tribe',
    url: 'https://www.chimneyrockpark.com',
    address: '174 Chimney Rock Park Rd, Chimney Rock, NC',
    zip: '28720',
  },
  {
    // DSSOLVR's site covers several taprooms; 14200 is VOWL
    name: 'VOWL',
    key: 'vowl',
    format: 'tribe',
    url: 'https://dssolvr.com',
    query: 'venue=14200',
    address: '63 1/2 N Lexington Ave, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Visit Cherokee',
    key: 'cherokee',
    format: 'tribe',
    url: 'https://visitcherokeenc.com',
    address: 'Cherokee, NC',
    zip: '28719',
    useEventLocation: true,
  },

  // iCal
  {
    name: 'Trailside Brewing Co',
    key: 'trailside',
    format: 'ical',
    url: 'https://calendar.google.com/calendar/ical/trailsidebrewingco%40gmail.com/public/basic.ics',
    address: '873 Lenox Park Dr, Hendersonville, NC',
    zip: '28739',
    page: 'https://trailsidebrews.com/weekly-specials--events',
  },
  {
    name: 'Little Jumbo',
    key: 'littlejumbo',
    format: 'ical',
    url: 'https://littlejumbobar.com/events.ics',
    address: '241 Broadway St, Asheville, NC',
    zip: '28801',
  },

  // Squarespace
  {
    name: 'Blue Mountain Pizza',
    key: 'bluemountainpizza',
    format: 'squarespace',
    url: 'https://www.bluemountainpizza.com/events',
    address: '55 N Main St, Weaverville, NC',
    zip: '28787',
    // Its entries are only an act's name; the hours are from its home page
    about: 'Live music at Blue Mountain Pizza, 6:30 to 8:30 PM.',
  },
  {
    // Tryon International's calendar is mostly horse shows and track meets
    name: 'Silver Spoon Saloon',
    key: 'silverspoon',
    format: 'squarespace',
    url: 'https://www.tryon.com/events',
    address: 'Tryon International, 25 International Blvd, Mill Spring, NC',
    zip: '28756',
    only: /silver spoon|music & entertainment|live performance|line danc/i,
  },
  {
    name: 'Antidote Cocktail Lounge',
    key: 'antidote',
    format: 'squarespace',
    url: 'https://www.antidote.bar/events',
    address: '151 Coxe Ave, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Peri Social House',
    key: 'perisocial',
    format: 'squarespace',
    url: 'https://www.perisocialhouse.com/calendar',
    address: '406 W State St, Black Mountain, NC',
    zip: '28711',
  },
  {
    name: 'Old Town District',
    key: 'oldtowndistrict',
    format: 'squarespace',
    url: 'https://www.oldtownbmt.com/events',
    address: '110 Black Mountain Ave, Black Mountain, NC',
    zip: '28711',
  },
  {
    name: 'Shamrock Irons Irish Pub',
    key: 'shamrockirons',
    format: 'squarespace',
    url: 'https://www.shamrockirons.com/events',
    address: '4 College St, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Capella on 9',
    key: 'capella',
    format: 'squarespace',
    url: 'https://www.capellaon9.com/upcomingevents',
    address: '10 Broadway St, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Mirrorball Gallery + Lounge',
    key: 'mirrorball',
    format: 'squarespace',
    url: 'https://mirrorballgallery.com/events',
    address: '84 Pacolet St, Tryon, NC',
    zip: '28782',
  },
  {
    name: 'Euda Wine',
    key: 'euda',
    format: 'squarespace',
    url: 'https://www.eudawine.com/events',
    address: '164 Commerce St, Suite 10, Old Fort, NC',
    zip: '28762',
  },
  {
    name: "Barley's Taproom",
    key: 'barleys',
    format: 'squarespace',
    url: 'https://www.barleystaproom.com/new-events-2',
    address: '42 Biltmore Ave, Asheville, NC',
    zip: '28801',
  },

  // JSON-LD
  {
    name: 'Revival',
    key: 'revival',
    format: 'jsonld',
    url: 'https://www.revivalavl.com/calendar',
    address: '66 Asheland Ave, Asheville, NC',
    zip: '28801',
  },
  {
    name: 'Eulogy',
    key: 'eulogy',
    format: 'jsonld',
    url: 'https://dice.fm/venue/eulogy-7bd7?lng=en-US',
    address: '10 Buxton Ave, Asheville, NC',
    zip: '28801',
  },

  {
    name: 'Wine Down on Main',
    key: 'winedown',
    format: 'winedown',
    url: 'https://www.winedownbrevardnc.com/live-music-calendar/',
    address: '28 E Main St, Brevard, NC',
    zip: '28712',
  },
];

// Matches the AI enrichment window, and keeps weekly trivia from filling the far future
const LOOKAHEAD_DAYS = 90;
const MAX_DESCRIPTION = 2000;
// The Tribe API has no end in sight for a calendar full of weekly events
const MAX_TRIBE_PAGES = 10;

// Calendar entries that aren't events anyone can come to: closures and opening hours, the day's
// food truck, staff days, private parties, members' programs. Checked against every title these
// calendars listed in December 2026; it is a word list, so a new kind of entry can slip by.
const NOT_AN_EVENT =
  /\bclosed\b|\bclosing early\b|\bhours\s*:|\blimited hours$|^open (?:on|christmas)\b|^food truck\b|\bfood truck$|\bstaff\b|\bprivate (?:event|party|rental)\b|\bmembers?[- ](?:only|preview)\b|\bpassholder\b|\bphoto contest\b|\bonline only\b|\bchamber of commerce\b/i;

// Titles that say nothing without the venue. Bare, they also make dedup merge one venue's
// New Year's Eve with another's.
const NEEDS_VENUE =
  /^(?:new year'?s eve|open mic(?: night)?|trivia(?: night)?|karaoke(?: night)?|live music|(?:chess|board game) club)!?$/i;

// Venues cancel by renaming the entry. Dropping it would leave the row we stored under its old
// title, still live, so it is stored as "Cancelled: ...", which the cleanup job removes.
const CANCELLED = /\b(?:cancel+ed|postponed)\b|^no (?:trivia|song swap|music|live music|jam)\b/i;

/** One event as a calendar gives it, before the venue's details are added. */
interface RawEvent {
  /** Unique and stable within the venue */
  id: string;
  title: string;
  startDate: Date;
  timeUnknown?: boolean;
  cancelled?: boolean;
  url?: string;
  description?: string;
  imageUrl?: string;
  price?: string;
  /** "Place, street, City, NC", used only with `useEventLocation` */
  location?: string;
  /** Categories, for `only` */
  labels?: string[];
}

/** Text that can be HTML, entity-encoded (Squarespace titles are, sometimes twice), or both. */
function cleanText(text: string | null | undefined): string {
  return text ? decodeHtmlEntities(stripHtml(text)) : '';
}

// ---------------------------------------------------------------------------
// The Events Calendar (WordPress)
// ---------------------------------------------------------------------------

interface TribeVenue {
  venue?: string;
  address?: string;
  city?: string;
}

interface TribeEvent {
  id: number;
  title: string;
  description?: string;
  url: string;
  start_date: string; // "2026-12-19 14:00:00", the venue's own clock
  all_day?: boolean;
  cost?: string;
  image?: { url?: string } | false;
  venue?: TribeVenue | TribeVenue[];
  categories?: { name: string }[];
}

export interface TribePage {
  events: TribeEvent[];
  total_pages: number;
}

/** "$16 – $30" and "Free" as written; anything else ("See below for pricing") is no price. */
function priceFromCost(cost: string | undefined): string | undefined {
  const text = cleanText(cost);
  if (/^(?:free|\$?0(?:\.00)?)$/i.test(text)) return 'Free';
  return /\$\s?\d/.test(text) && text.length <= 30 ? text.replace(/\.00\b/g, '') : undefined;
}

export function readTribe(page: TribePage): RawEvent[] {
  // All-day entries on these calendars are closures, game days and photo contests
  return page.events
    .filter((event) => !event.all_day)
    .map((event) => {
      const [day, time] = event.start_date.split(' ');
      // The Dugout leaves the time off and WordPress makes it midnight
      const timeUnknown = time === '00:00:00';
      const place = Array.isArray(event.venue) ? event.venue[0] : event.venue;
      return {
        // A weekly event has one page per date, with the date in its address
        id: `${event.id}`,
        title: event.title,
        // The local time, not utc_start_date: The Purple Onion's site is set to a fixed UTC-5
        startDate: parseAsEastern(day, timeUnknown ? undefined : time),
        timeUnknown,
        url: event.url,
        description: event.description,
        imageUrl: event.image ? event.image.url : undefined,
        price: priceFromCost(event.cost),
        location: [place?.venue, place?.address, place?.city].filter(Boolean).join(', '),
        labels: event.categories?.map((category) => category.name),
      };
    });
}

async function fetchTribe(venue: VenueCalendar, now: Date, horizon: Date): Promise<RawEvent[]> {
  const events: RawEvent[] = [];
  for (let page = 1, pages = 1; page <= Math.min(pages, MAX_TRIBE_PAGES); page++) {
    const params = new URLSearchParams({
      per_page: '50',
      page: String(page),
      start_date: getDateStringEastern(now),
      end_date: getDateStringEastern(horizon),
    });
    const url = `${venue.url}/wp-json/tribe/events/v1/events?${params}${venue.query ? `&${venue.query}` : ''}`;
    const response = await fetchEventData(
      url,
      { cache: 'no-store', headers: { Accept: 'application/json' } },
      undefined,
      venue.name
    );
    const data = (await response.json()) as TribePage;
    if (!Array.isArray(data.events)) throw new Error('Calendar response has no events list');
    await debugSave(`venue-${venue.key}-${page}.json`, data);
    events.push(...readTribe(data));
    pages = data.total_pages;
  }
  return events;
}

// ---------------------------------------------------------------------------
// Squarespace
// ---------------------------------------------------------------------------

export interface SquarespacePage {
  upcoming?: {
    id: string;
    title: string;
    startDate: number; // epoch ms
    fullUrl: string;
    body?: string | null;
    excerpt?: string | null;
    assetUrl?: string;
    categories?: string[];
  }[];
}

export function readSquarespace(page: SquarespacePage, pageUrl: string): RawEvent[] {
  if (!Array.isArray(page.upcoming)) throw new Error('Events page has no upcoming list');
  return page.upcoming.map((event) => ({
    id: event.id,
    title: event.title,
    // Squarespace stores stray milliseconds
    startDate: new Date(Math.floor(event.startDate / 60000) * 60000),
    url: new URL(event.fullUrl, pageUrl).href,
    description: event.body || event.excerpt || undefined,
    // Without a picture assetUrl is just a folder, ending in a slash
    imageUrl: event.assetUrl && !event.assetUrl.endsWith('/') ? event.assetUrl : undefined,
    labels: event.categories,
  }));
}

// ---------------------------------------------------------------------------
// JSON-LD
// ---------------------------------------------------------------------------

interface JsonLdOffer {
  url?: string;
  price?: string | number;
  lowPrice?: string | number;
}

interface JsonLdEvent {
  name: string;
  startDate: string;
  eventStatus?: string;
  url?: string;
  description?: string;
  image?: string | string[];
  offers?: JsonLdOffer | JsonLdOffer[];
}

export function readJsonLd(html: string): RawEvent[] {
  const nodes = findJsonLdEvents<JsonLdEvent>(html);
  const events = nodes.flatMap((node) => {
    const offer = Array.isArray(node.offers) ? node.offers[0] : node.offers;
    const url = node.url || offer?.url;
    if (!url) return [];
    const price = offer?.price ?? offer?.lowPrice;
    return {
      id: new URL(url).pathname.split('/').pop()!,
      title: node.name,
      startDate: new Date(node.startDate),
      cancelled: /cancelled|postponed/i.test(node.eventStatus ?? ''),
      url,
      description: node.description,
      imageUrl: Array.isArray(node.image) ? node.image[0] : node.image,
      price: price === undefined ? undefined : formatPrice(price),
    };
  });
  // Both pages carry dozens all year, so none means the markup changed
  if (events.length === 0) throw new Error('No events in the page data');
  return events;
}

// ---------------------------------------------------------------------------
// Wine Down on Main
// ---------------------------------------------------------------------------

const MONTHS =
  'January|February|March|April|May|June|July|August|September|October|November|December';

/** The page gives no year: the one that puts the date nearest to today. */
function nearestYear(month: number, day: number, now: Date): number {
  const year = Number(getDateStringEastern(now).slice(0, 4));
  const distance = (y: number) => Math.abs(Date.UTC(y, month - 1, day) - now.getTime());
  return [year - 1, year, year + 1].sort((a, b) => distance(a) - distance(b))[0];
}

/**
 * Each show is a picture, then the act in an <h2>, "Thursday, December 24 – 4:30-6:30PM" in an
 * <h3>, and a bio in <p>s.
 */
export function readWineDown(html: string, now: Date): RawEvent[] {
  const body = html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, '');
  const blocks = body.split(/(?=<h2\b)/i);
  const events: RawEvent[] = [];
  for (let i = 1; i < blocks.length; i++) {
    const title = cleanText(blocks[i].match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i)?.[1]);
    const when = cleanText(blocks[i].match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)?.[1]);
    const date = when.match(new RegExp(`\\b(${MONTHS})\\s+(\\d{1,2})\\b(.*)`, 'i'));
    if (!title || !date) continue;

    const month = MONTHS.toLowerCase().split('|').indexOf(date[1].toLowerCase()) + 1;
    const dayOfMonth = Number(date[2]);
    const day = [
      nearestYear(month, dayOfMonth, now),
      String(month).padStart(2, '0'),
      String(dayOfMonth).padStart(2, '0'),
    ].join('-');
    // "6PM", "4:30-6:30PM", "6-8 PM": afternoon or evening unless it says AM
    const clock = date[3].match(/(\d{1,2})(?::(\d{2}))?\s*(?:(am|pm)?\s*[-\u2013]\s*\d|pm)/i);
    const hour = clock && (Number(clock[1]) % 12) + (clock[3]?.toLowerCase() === 'am' ? 0 : 12);
    const time = clock ? `${String(hour).padStart(2, '0')}:${clock[2] ?? '00'}:00` : undefined;

    // The act's picture is the last one before its name, unless that belongs to the act above
    // (data-src when it loads lazily; src is then a placeholder that isn't a link)
    const pictures = [...blocks[i - 1].matchAll(/\s(?:data-)?src="(https:[^"]+)"/g)];
    const paragraphs = [...blocks[i].matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)];
    events.push({
      // One act a night, so a change of act updates the night's row
      id: day,
      title,
      startDate: parseAsEastern(day, time),
      timeUnknown: !time,
      description: paragraphs.map((paragraph) => cleanText(paragraph[1])).join(' '),
      imageUrl: pictures.at(-1)?.[1],
    });
  }
  if (events.length === 0) throw new Error('No shows found on the page');
  return events;
}

// ---------------------------------------------------------------------------

async function readVenue(venue: VenueCalendar, now: Date, horizon: Date): Promise<RawEvent[]> {
  if (venue.format === 'tribe') return fetchTribe(venue, now, horizon);

  const url = venue.format === 'squarespace' ? `${venue.url}?format=json` : venue.url;
  const response = await fetchEventData(url, { cache: 'no-store' }, undefined, venue.name);
  const body = await response.text();
  await debugSave(`venue-${venue.key}.txt`, body);

  switch (venue.format) {
    case 'squarespace':
      return readSquarespace(JSON.parse(body) as SquarespacePage, venue.url);
    case 'jsonld':
      return readJsonLd(body);
    case 'winedown':
      return readWineDown(body, now);
    case 'ical': {
      const occurrences = await expandCalendar(body, now, horizon);
      return occurrences.map(({ entry, id, startDate }) => ({
        id,
        title: entry.summary ?? '',
        startDate,
        cancelled: entry.status === 'CANCELLED',
        // Little Jumbo's links end in the act and the date, which change with the lineup and
        // would leave the old row behind; its site needs only the number
        url: (typeof entry.url === 'string' ? entry.url : entry.url?.val)?.replace(
          /(littlejumbobar\.com\/events\/\d+)\/.*/,
          '$1'
        ),
        description: entry.description,
      }));
    }
  }
}

/** The venue's public events between `now` and `horizon`, ready to store. */
export function toScrapedEvents(
  venue: VenueCalendar,
  raw: RawEvent[],
  now: Date,
  horizon: Date
): ScrapedEvent[] {
  const events = new Map<string, ScrapedEvent>();
  const startOfToday = parseAsEastern(getDateStringEastern(now), '00:00:00');
  for (const event of raw) {
    const ownTitle = cleanText(event.title);
    if (!ownTitle || NOT_AN_EVENT.test(ownTitle)) continue;
    let title = `${venue.titlePrefix ?? ''}${ownTitle}`;
    if (NEEDS_VENUE.test(ownTitle.replace(/\u2019/g, "'"))) {
      title = `${ownTitle.replace(/!$/, '')} at ${venue.name}`;
    }
    if (event.cancelled || CANCELLED.test(ownTitle)) title = `Cancelled: ${title}`;
    // Tonight's show stays listed when only its date is known
    const from = event.timeUnknown ? startOfToday : now;
    if (!(event.startDate >= from && event.startDate <= horizon)) continue;
    const labels = [title, ...(event.labels ?? []).map(cleanText)];
    if (venue.only && !labels.some((label) => venue.only!.test(label))) continue;

    const description = cleanText(event.description).slice(0, MAX_DESCRIPTION) || venue.about;
    // Trailside (the one with a `page`) links entries to whatever was at hand: a product page
    // shared by several dates, an Apple Mail message
    const url = (!venue.page && event.url) || `${venue.page ?? venue.url}#${event.id}`;
    const ownLocation = venue.useEventLocation && cleanText(event.location);
    // One row per URL: a page listing an event twice keeps the first
    if (events.has(url)) continue;
    events.set(url, {
      sourceId: `${venue.key}-${event.id}`,
      source: 'VENUE_CALENDAR',
      title,
      description,
      startDate: event.startDate,
      timeUnknown: event.timeUnknown ?? false,
      location: ownLocation ? `${ownLocation}, NC` : `${venue.name}, ${venue.address}`,
      zip: venue.zip,
      organizer: venue.name,
      // Only a price the description states outright. A guess ("Ticketed", or a bingo night's $100
      // prizes) would keep dedup from taking the real one off another source's copy.
      price: event.price ?? tryExtractPrice(description, 'Unknown', undefined, 'high'),
      url,
      imageUrl: event.imageUrl,
    });
  }
  return [...events.values()].sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
}

/** Throws when the calendar can't be read, so the scrape job records that venue as failed. */
export async function scrapeVenueCalendar(venue: VenueCalendar): Promise<ScrapedEvent[]> {
  const now = new Date();
  const horizon = new Date(now.getTime() + LOOKAHEAD_DAYS * 86400000);
  const raw = await readVenue(venue, now, horizon);
  if (raw.length > 0 && raw.every((event) => isNaN(event.startDate.getTime()))) {
    throw new Error('No event has a readable date');
  }
  const events = toScrapedEvents(venue, raw, now, horizon);
  console.log(`[VenueCalendars] ${venue.name}: ${events.length} events`);
  return events;
}
