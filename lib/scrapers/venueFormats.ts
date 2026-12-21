/**
 * Readers for calendar platforms and venue pages without a standard feed.
 *
 * Each takes a page or API response as text and returns its events, with no network of its own, so
 * it can be tested on a sample. venueCalendars.ts decides which venue uses which, fetches, and
 * turns the result into rows. Each throws when the page isn't what it expects, so a redesign shows
 * up as a failed venue instead of an empty calendar.
 */

import * as cheerio from 'cheerio';
import { findJsonLdEvents } from './jsonld';
import { decodeHtmlEntities, formatPrice, stripHtml } from '@/lib/utils/parsers';
import { getDateStringEastern, parseAsEastern } from '@/lib/utils/timezone';

/** One event as a calendar gives it, before the venue's details are added. */
export interface RawEvent {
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
  /** Categories and the like, for `only` and `except` */
  labels?: string[];
}

/** Text that can be HTML, entity-encoded (Squarespace titles are, sometimes twice), or both. */
export function cleanText(text: string | null | undefined): string {
  return text ? decodeHtmlEntities(stripHtml(text)) : '';
}

/** "$16 – $30" and "Free" as written; anything else ("See below for pricing") is no price. */
export function priceFromCost(cost: string | undefined): string | undefined {
  const text = cleanText(cost);
  if (/^(?:free|\$?0(?:\.00)?)$/i.test(text)) return 'Free';
  return /\$\s?\d/.test(text) && text.length <= 30 ? text.replace(/\.00\b/g, '') : undefined;
}

// ---------------------------------------------------------------------------
// Dates and times as people write them
// ---------------------------------------------------------------------------

export const MONTH_NAMES =
  'January|February|March|April|May|June|July|August|September|October|November|December';
const MONTH_LIST = MONTH_NAMES.toLowerCase().split('|');
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** 1-12 for "January" or "Jan" */
export function monthNumber(name: string): number {
  return MONTH_LIST.findIndex((month) => month.startsWith(name.slice(0, 3).toLowerCase())) + 1;
}

export function isoDay(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function weekday(day: string): number {
  return new Date(`${day}T12:00:00Z`).getUTCDay();
}

/** Every day from `from` to `to`, both included, as YYYY-MM-DD */
function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += 86400000) {
    days.push(new Date(t).toISOString().slice(0, 10));
  }
  return days;
}

/** For a page that gives no year: the one that puts the date nearest to today. */
export function nearestYear(month: number, day: number, now: Date): number {
  const year = Number(getDateStringEastern(now).slice(0, 4));
  const distance = (y: number) => Math.abs(Date.UTC(y, month - 1, day) - now.getTime());
  return [year - 1, year, year + 1].sort((a, b) => distance(a) - distance(b))[0];
}

/** "6:30pm" or "7 PM" as HH:MM:00, from the first time in the text */
function clockTime(text: string | undefined): string | undefined {
  const match = text?.match(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b/i);
  if (!match) return undefined;
  const hour = (Number(match[1]) % 12) + (match[3].toLowerCase() === 'p' ? 12 : 0);
  return `${String(hour).padStart(2, '0')}:${match[2] ?? '00'}:00`;
}

/** What a clock in `timeZone` shows at an instant, as YYYY-MM-DD and HH:MM:00 */
function wallClock(date: Date, timeZone: string): { day: string; time: string } {
  // Swedish dates are already in this order
  const [day, time] = date.toLocaleString('sv-SE', { timeZone }).split(' ');
  return { day, time: `${time.slice(0, 5)}:00` };
}

function httpsUrl(url: string | undefined): string | undefined {
  return url?.startsWith('//') ? `https:${url}` : url;
}

// ---------------------------------------------------------------------------
// SpotHopper (restaurant sites)
// ---------------------------------------------------------------------------

/**
 * An events page has one card per event and, on most sites, a grid with every date of the
 * recurring ones. Without the grid a card gives only its next date. That is all we take then: the
 * card's "Every Sunday" is wrong for an event that runs every other week.
 */
export function readSpotHopper(html: string, now: Date): RawEvent[] {
  const $ = cheerio.load(html);
  const cards = new Map(
    $('[data-origin-event-id]')
      .toArray()
      .map((marker) => {
        const card = $(marker).closest('.event-calendar-card, section');
        const image = card.find('img.event-image, .event-image-holder img').attr('src');
        return [
          $(marker).attr('data-event-id')!,
          {
            // The id of the series; data-event-id is a different one for each date
            series: $(marker).attr('data-origin-event-id')!,
            recurring: $(marker).attr('data-is-recurring') !== 'false',
            // SpotHopper's stock posts: Mardi Gras, National Margarita Day
            stock: Boolean($(marker).attr('data-spot-promotion-id')),
            title: card.find('h2').first().text(),
            day: card.find('.event-day').first().text(),
            time: card.find('.event-time').first().text(),
            description: card.find('.event-info-text').first().html() ?? undefined,
            imageUrl: httpsUrl(image),
          },
        ] as const;
      })
  );
  const grid = $('.day-card');
  if (grid.length === 0 && cards.size === 0 && $('.empty-content-message').length === 0) {
    throw new Error('No calendar on the page');
  }

  if (cards.size === 0 && $('.calendar-day-event').length > 0) {
    throw new Error('Calendar entries without their events');
  }

  const dated: { cardId: string; day: string; time: string }[] = [];
  if (grid.length > 0) {
    for (const cell of grid.toArray()) {
      for (const entry of $(cell).find('.calendar-day-event').toArray()) {
        dated.push({
          cardId: $(entry).attr('data-event-id')!,
          day: $(cell).attr('data-date')!,
          time: $(entry).find('.ev-time').text(),
        });
      }
    }
  } else {
    for (const [cardId, card] of cards) {
      const date = card.day.match(new RegExp(`(${MONTH_NAMES})\\s+(\\d{1,2})`, 'i'));
      if (!date) continue;
      const month = monthNumber(date[1]);
      const day = Number(date[2]);
      dated.push({
        cardId,
        day: isoDay(nearestYear(month, day, now), month, day),
        time: card.time,
      });
    }
  }

  if (dated.length > 0 && dated.every(({ time }) => !time.trim())) {
    throw new Error('Calendar entries without times');
  }

  return dated.flatMap(({ cardId, day, time }) => {
    const card = cards.get(cardId);
    const clock = clockTime(time);
    // "All day" entries are drink specials and theme days
    if (!card || card.stock || !clock) return [];
    return {
      // A one-off keeps its id when it moves to another day
      id: card.recurring ? `${card.series}-${day}` : card.series,
      title: card.title,
      startDate: parseAsEastern(day, clock),
      description: card.description,
      imageUrl: card.imageUrl,
    };
  });
}

// ---------------------------------------------------------------------------
// Wix Events
// ---------------------------------------------------------------------------

interface WixEvent {
  id: string;
  title: string;
  slug: string;
  description?: string;
  status?: number;
  mainImage?: { url?: string };
  scheduling?: { config?: { scheduleTbd?: boolean; startDate?: string } };
}

/** Wix puts each widget's data in the page, under keys that differ by site. */
export function readWix(html: string, eventPage?: string): RawEvent[] {
  const data = html.match(
    /<script type="application\/json" id="wix-warmup-data">([\s\S]*?)<\/script>/
  )?.[1];
  const lists: WixEvent[][] = [];
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    const { events, hasMore } = value as { events?: unknown; hasMore?: unknown };
    // The widget's own list, not some other object that happens to have an `events` key
    if (Array.isArray(events) && typeof hasMore === 'boolean') lists.push(events as WixEvent[]);
    else Object.values(value).forEach(visit);
  };
  if (data) visit(JSON.parse(data));
  if (lists.length === 0) throw new Error('No Wix events list on the page');

  return lists.flat().flatMap((event) => {
    const schedule = event.scheduling?.config;
    if (!schedule) throw new Error('Wix event without a schedule');
    if (!schedule.startDate || schedule.scheduleTbd) return [];
    return {
      id: event.id,
      title: event.title,
      startDate: new Date(schedule.startDate),
      cancelled: event.status === 3,
      url: eventPage && `${eventPage}${event.slug}`,
      description: event.description,
      imageUrl: event.mainImage?.url,
    };
  });
}

// ---------------------------------------------------------------------------
// Arryved (brewery sites on one WordPress theme)
// ---------------------------------------------------------------------------

/** The events page lists every event, but only its event pages give the times. */
export function readArryvedList(html: string): Omit<RawEvent, 'startDate'>[] {
  const $ = cheerio.load(html);
  const boxes = $('a.excerpt-box');
  if (boxes.length === 0 && !/nothing coming up/i.test($('body').text())) {
    throw new Error('No events list on the page');
  }
  return boxes.toArray().map((box) => ({
    id:
      $(box)
        .attr('class')!
        .match(/\bpost-(\d+)/)?.[1] ?? '',
    title: $(box).find('.excerpt-box-title').text(),
    url: $(box).attr('href')!,
    imageUrl: $(box).find('img.image').attr('src'),
    labels: $(box)
      .find('.excerpt-box-category')
      .toArray()
      .map((tag) => $(tag).text().trim()),
  }));
}

/**
 * An event page's label: "January 1, 2027 6:00 pm - 8:00 pm", without the year when it is this
 * one, or only "December 21". A span of days with no time ("December 1 - December 31") is a
 * month's poster, not an event.
 */
export function readArryvedPage(
  html: string,
  now: Date
): Pick<RawEvent, 'startDate' | 'timeUnknown' | 'description'> | undefined {
  const $ = cheerio.load(html);
  const label = $('.ui-label[title]').first().attr('title');
  if (!label) throw new Error('No date on the event page');
  const match = label.match(
    new RegExp(`^(${MONTH_NAMES}) (\\d{1,2})(?:, (\\d{4}))?(?: (\\d{1,2}:\\d{2} [ap]m))?`, 'i')
  );
  if (!match) throw new Error(`Unreadable date: ${label}`);
  if (!match[4] && label.includes(' - ')) return undefined;
  const month = monthNumber(match[1]);
  const day = Number(match[2]);
  const time = clockTime(match[4]);
  return {
    startDate: parseAsEastern(
      isoDay(Number(match[3]) || nearestYear(month, day, now), month, day),
      time
    ),
    timeUnknown: !time,
    description: $('.layout-content').first().html() ?? undefined,
  };
}

// ---------------------------------------------------------------------------
// Localist (college calendars)
// ---------------------------------------------------------------------------

export interface LocalistPage {
  events?: {
    event: {
      id: number;
      title: string;
      status: string;
      experience?: string;
      recurring?: boolean;
      free?: boolean;
      ticket_cost?: string | null;
      description_text?: string;
      photo_url?: string;
      localist_url: string;
      location_name?: string;
      address?: string;
      filters?: { event_audiences?: { name: string }[]; event_types?: { name: string }[] };
      event_instances: { event_instance: { id: number; start: string; all_day: boolean } }[];
    };
  }[];
  page?: { total: number };
}

/** A college's events, without the ones marked as being for its students. */
export function readLocalist(page: LocalistPage): RawEvent[] {
  if (!Array.isArray(page.events)) throw new Error('Calendar response has no events list');
  return page.events.flatMap(({ event }) => {
    const audiences = event.filters?.event_audiences?.map((audience) => audience.name) ?? [];
    const types = event.filters?.event_types?.map((type) => type.name) ?? [];
    if (audiences.length > 0 && !audiences.some((name) => /public|everyone/i.test(name))) return [];
    // Away games, and home games at times their own descriptions contradict
    if (types.includes('Athletic') || event.experience === 'virtual') return [];
    // "Bryson Gym, 102 Upper College Rd, Swannanoa": some name only a room, which says nothing alone
    const place = [event.location_name, event.address]
      .filter(Boolean)
      .map((part) => part!.replace(/,? NC\b.*$/, ''))
      .join(', ');
    return event.event_instances
      .filter(({ event_instance: instance }) => !instance.all_day)
      .map(({ event_instance: instance }) => ({
        id: `${instance.id}`,
        title: event.title,
        startDate: new Date(instance.start),
        cancelled: /cancell?ed|postponed/i.test(event.status),
        url: event.recurring ? `${event.localist_url}#${instance.id}` : event.localist_url,
        description: event.description_text,
        imageUrl: event.photo_url,
        price: event.free ? 'Free' : priceFromCost(event.ticket_cost ?? undefined),
        location: /\b\d+ [A-Z]/.test(place) ? place : undefined,
        labels: types,
      }));
  });
}

// ---------------------------------------------------------------------------
// Elfsight event calendar (a widget; Hi-Wire Brewing)
// ---------------------------------------------------------------------------

interface ElfsightEvent {
  id: string;
  name: string;
  start: { date: string; time?: string };
  repeatPeriod: string;
  repeatFrequency?: string;
  repeatInterval?: number;
  repeatWeeklyOnDays?: string[];
  repeatEnds?: string;
  repeatEndsDate?: { date: string } | null;
  repeatEndsOccurrences?: number;
  description?: string;
  coverImage?: { url?: string } | null;
  eventType?: string[];
  location?: string[];
  visible?: boolean;
}

interface ElfsightSettings {
  events: ElfsightEvent[];
  locations: { id: string; name: string; address: string }[];
  eventTypes: { id: string; name: string }[];
}

/** The days an event falls on, up to `lastDay`. */
function elfsightDays(event: ElfsightEvent, lastDay: string): string[] {
  const first = event.start.date;
  const on = (event.repeatWeeklyOnDays ?? []).map((day) =>
    DAY_NAMES.findIndex((name) => name.startsWith(day))
  );
  // Only a custom repeat uses these: on the ready-made ones they are leftovers (Hi-Wire's
  // Wednesday trivia began in 2026 and "ends" in 2024)
  const custom = event.repeatPeriod === 'custom';
  const end = custom && event.repeatEnds === 'onDate' ? event.repeatEndsDate?.date : undefined;
  const days = daysBetween(first, end && end < lastDay ? end : lastDay);

  let dates: string[];
  if (event.repeatPeriod === 'weeklyOn') {
    dates = days.filter((day) => weekday(day) === weekday(first));
  } else if (custom && event.repeatFrequency === 'weekly' && event.repeatInterval === 1) {
    dates = days.filter((day) => on.includes(weekday(day)));
  } else if (event.repeatPeriod === 'nthDayInMonth') {
    // "The second Sunday", taken from the first date
    const nth = (day: string) => Math.ceil(Number(day.slice(8)) / 7);
    dates = days.filter((day) => weekday(day) === weekday(first) && nth(day) === nth(first));
  } else {
    // A one-off, or a repeat we haven't seen in use: only the date it gives
    dates = [first];
  }
  return custom && event.repeatEnds === 'afterOccurrences'
    ? dates.slice(0, event.repeatEndsOccurrences)
    : dates;
}

export function readElfsight(json: string, horizon: Date): RawEvent[] {
  const widgets = (
    JSON.parse(json) as {
      data?: { widgets?: Record<string, { data?: { settings?: ElfsightSettings } }> };
    }
  ).data?.widgets;
  const settings = Object.values(widgets ?? {})[0]?.data?.settings;
  if (!Array.isArray(settings?.events)) throw new Error('Widget has no events list');

  const lastDay = getDateStringEastern(horizon);
  return settings.events
    .filter((event) => event.visible !== false && event.start.time)
    .flatMap((event) => {
      return elfsightDays(event, lastDay).map((day) => ({
        id: event.repeatPeriod === 'noRepeat' ? event.id : `${event.id}-${day}`,
        title: event.name,
        startDate: parseAsEastern(day, `${event.start.time}:00`),
        description: event.description,
        imageUrl: event.coverImage?.url,
        labels: [
          ...settings.locations
            .filter(({ id }) => event.location?.includes(id))
            .map(({ name }) => name),
          ...settings.eventTypes
            .filter(({ id }) => event.eventType?.includes(id))
            .map(({ name }) => name),
        ],
      }));
    });
}

// ---------------------------------------------------------------------------
// Builder.io (Appalachian Mountain Brewery)
// ---------------------------------------------------------------------------

export interface BuilderPage {
  results?: {
    id: string;
    published?: string;
    data: {
      title: string;
      fromDate: number; // epoch ms
      toDate?: number;
      recurring?: boolean;
      recurringDay?: Record<string, boolean>;
      description?: string;
      featuredImage?: string;
      venueAddress?: string;
      url: string;
    };
  }[];
}

/** A weekly event is one entry, with its first date, its last and the days it is on. */
export function readBuilder(page: BuilderPage, site: string, now: Date, horizon: Date): RawEvent[] {
  if (!Array.isArray(page.results)) throw new Error('Calendar response has no events list');
  const today = getDateStringEastern(now);
  return page.results
    .filter((entry) => entry.published === 'published')
    .flatMap(({ id, data }) => {
      const first = new Date(data.fromDate);
      const event = {
        title: data.title,
        description: data.description,
        imageUrl: data.featuredImage,
        labels: [data.venueAddress ?? ''],
      };
      const url = new URL(data.url, site).href;
      if (!data.recurring) return [{ ...event, id, url, startDate: first }];

      const firstDay = getDateStringEastern(first);
      const last = new Date(Math.min(horizon.getTime(), data.toDate ?? Infinity));
      const on = Object.entries(data.recurringDay ?? {})
        .filter(([, active]) => active)
        .map(([name]) => DAY_NAMES.indexOf(name.slice(0, 3)));
      return daysBetween(firstDay > today ? firstDay : today, getDateStringEastern(last))
        .filter((day) => on.includes(weekday(day)))
        .map((day) => ({
          ...event,
          id: `${id}-${day}`,
          url: `${url}#${day}`,
          startDate: parseAsEastern(day, wallClock(first, 'America/New_York').time),
        }));
    });
}

// ---------------------------------------------------------------------------
// JSON-LD on each event's own page
// ---------------------------------------------------------------------------

interface JsonLdPageEvent {
  name: string;
  startDate: string;
  eventStatus?: string;
  description?: string;
  image?: string | { url?: string };
  offers?: { price?: string | number } | { price?: string | number }[];
}

/** `series`: the page is one event with many dates, so the date is part of what identifies it. */
export function readJsonLdPage(html: string, url: string, series: boolean): RawEvent[] {
  const slug = new URL(url).pathname.split('/').filter(Boolean).pop()!;
  const nodes = findJsonLdEvents<JsonLdPageEvent>(html);
  if (nodes.length === 0) throw new Error('No event on the page');
  const seen = new Set<string>();
  return nodes.map((node) => {
    // Humanitix writes the offset as -0500, which Date only promises to read with a colon
    const startDate = new Date(node.startDate.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    let day = isNaN(startDate.getTime()) ? '' : getDateStringEastern(startDate);
    // A second session on the same day
    if (seen.has(day)) day += `-${node.startDate.slice(11, 16)}`;
    seen.add(day);
    const prices = [node.offers ?? []]
      .flat()
      .map((offer) => parseFloat(String(offer.price)))
      .filter(Number.isFinite);
    return {
      id: series ? `${slug}-${day}` : slug,
      title: node.name,
      startDate,
      cancelled: /cancell?ed|postponed/i.test(node.eventStatus ?? ''),
      url: series ? `${url}#${day}` : url,
      description: node.description,
      imageUrl: typeof node.image === 'string' ? node.image : node.image?.url,
      price: prices.length > 0 ? formatPrice(Math.min(...prices)) : undefined,
    };
  });
}

// ---------------------------------------------------------------------------
// The Mule at Devil's Foot
// ---------------------------------------------------------------------------

export function readDevilsFoot(html: string, pageUrl: string): RawEvent[] {
  const $ = cheerio.load(html);
  const cards = $('article[data-event]');
  const container = $('[data-cards]');
  if (container.length === 0 || (cards.length === 0 && container.children().length > 0)) {
    throw new Error('No calendar on the page');
  }
  return (
    cards
      .toArray()
      // Holiday closures and month-long themes
      .filter((card) => $(card).attr('data-all-day') !== 'true')
      .map((card) => {
        const url = new URL($(card).attr('data-url')!, pageUrl).href;
        return {
          id: url.split('/').pop()!,
          title: $(card).attr('data-title')!,
          startDate: new Date(Number($(card).attr('data-start')) * 1000),
          url,
          description: $(card).find('.mc-description').html() ?? undefined,
          imageUrl: httpsUrl($(card).find('img').attr('src')),
        };
      })
  );
}

// ---------------------------------------------------------------------------
// Southern Appalachian Brewery
// ---------------------------------------------------------------------------

/**
 * An old version of The Events Calendar, with no API. The start time is only in the title, as
 * "(7-9pm)". Entries without one are opening hours, closures and food trucks.
 */
export function readSouthernAppalachian(html: string): { events: RawEvent[]; next?: string } {
  const $ = cheerio.load(html);
  if ($('#tec-events-loop').length === 0) throw new Error('No events list on the page');
  const events = $('.tec-event')
    .toArray()
    .flatMap((entry) => {
      const link = $(entry).find('.entry-title a');
      const title = link.text().trim();
      const hours = title.match(
        /\s*\((\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*[-\u2013]\s*(\d{1,2})(?::\d{2})?\s*(am|pm))?\)$/i
      );
      const date = $(entry)
        .find('.tec-event-meta-value')
        .first()
        .text()
        .match(new RegExp(`(${MONTH_NAMES}) (\\d{1,2}), (\\d{4})`, 'i'));
      if (!date) throw new Error('Event without a date');
      if (!hours || (!hours[3] && !hours[5])) return [];
      // "7-9pm" starts in the evening; "11-2pm" can't, or it would end before it began
      const half =
        hours[3] ??
        (Number(hours[1]) % 12 <= Number(hours[4]) % 12
          ? hours[5]
          : hours[5].toLowerCase() === 'pm'
            ? 'am'
            : 'pm');
      return {
        id: $(entry).attr('id')!.replace('post-', ''),
        title: title.slice(0, hours.index),
        startDate: parseAsEastern(
          isoDay(Number(date[3]), monthNumber(date[1]), Number(date[2])),
          clockTime(`${hours[1]}:${hours[2] ?? '00'} ${half}`)
        ),
        url: link.attr('href'),
        description: $(entry).find('.tec-event-entry').html() ?? undefined,
      };
    });
  return { events, next: $('.tec-nav-next a').attr('href') };
}

// ---------------------------------------------------------------------------
// Wortham Center
// ---------------------------------------------------------------------------

export interface WorthamShow {
  url: string;
  title: string;
  presenter: string;
  imageUrl?: string;
  /** The run's first and last day */
  firstDay: string;
  lastDay: string;
}

export function readWorthamList(html: string): { shows: WorthamShow[]; next?: string } {
  const $ = cheerio.load(html);
  const teasers = $('.event-teaser');
  if (teasers.length === 0) throw new Error('No events list on the page');
  const shows = teasers.toArray().flatMap((teaser) => {
    const link = $(teaser).find('h3 a');
    const days = [
      ...$(teaser)
        .text()
        .matchAll(new RegExp(`(${MONTH_NAMES}) (\\d{1,2}), (\\d{4})`, 'gi')),
    ].map((date) => isoDay(Number(date[3]), monthNumber(date[1]), Number(date[2])));
    if (days.length === 0) return [];
    return {
      url: link.attr('href')!,
      title: link.text(),
      presenter: $(teaser).find('.presentation-byline').text().trim(),
      imageUrl: $(teaser).find('img').attr('src'),
      firstDay: days[0],
      lastDay: days.at(-1)!,
    };
  });
  if (shows.length === 0) throw new Error('Shows without dates');
  return { shows, next: $('.pagination-next a').attr('href') };
}

/**
 * Every performance in one line of a show's page, as YYYY-MM-DDTHH:MM:
 * "Thu–Sat, Jan 21–23 • 7 pm", "Fri & Sat, Feb 5–20 2027 • 7:30 pm" (only those weekdays),
 * "Sat & Sun, Jan 16 & 17, 2027 • 1 pm & 5 pm".
 */
export function worthamPerformances(line: string, year: number): string[] {
  const day = '(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)[a-z]*';
  const match = line.match(
    new RegExp(
      `^(${day}(?:[\\s,&\u2013-]+${day})*),?\\s+([A-Z][a-z]{2})[a-z]*\\.?\\s+([\\d\\s,&\u2013-]+?)(?:,?\\s+(\\d{4}))?\\s*\u2022\\s*(.+)$`
    )
  );
  const month = match ? monthNumber(match[2]) : 0;
  if (!match || !month) return [];

  const named = [...match[1].matchAll(/[A-Z][a-z]{2}/g)].map((name) =>
    DAY_NAMES.indexOf(name[0].toLowerCase())
  );
  const on = new Set(named);
  if (/[\u2013-]/.test(match[1])) {
    for (let d = named[0]; d !== named[1]; d = (d + 1) % 7) on.add(d);
  }
  const y = Number(match[4]) || year;
  const days = match[3].split(/[,&]/).flatMap((part) => {
    const [from, to = from] = part.trim().split(/\s*[\u2013-]\s*/);
    return daysBetween(isoDay(y, month, Number(from)), isoDay(y, month, Number(to)));
  });
  const times = [...match[5].matchAll(/\d{1,2}(?::\d{2})?\s*[ap]m/gi)].map((time) =>
    clockTime(time[0])!.slice(0, 5)
  );
  return days
    .filter((d) => on.has(weekday(d)))
    .flatMap((d) => times.map((time) => `${d}T${time}`))
    .sort();
}

export function readWorthamPage(html: string, show: WorthamShow): RawEvent[] {
  const $ = cheerio.load(html);
  const year = Number(show.firstDay.slice(0, 4));
  const performancesIn = (heading: string) =>
    heading
      .split('\n')
      // A line may leave out the year, and a run may go into January
      .flatMap((line) => [year, year + 1].flatMap((y) => worthamPerformances(line.trim(), y)))
      .filter((start) => start.slice(0, 10) >= show.firstDay && start.slice(0, 10) <= show.lastDay);
  // The dates are in a heading under the title, one line per set of performances. Some shows have
  // a subtitle in one before it.
  const headings = $('h1.event-title').nextAll().find('h4').addBack('h4');
  headings.find('br').replaceWith('\n');
  const heading = headings
    .toArray()
    .find((element) => performancesIn($(element).text()).length > 0);
  if (!heading) throw new Error('No performance times on the page');
  const performances = performancesIn($(heading).text());
  const description = $(heading)
    .nextAll('p')
    .toArray()
    .map((paragraph) => $(paragraph).text().trim())
    .filter(Boolean)
    .join(' ');
  const slug = new URL(show.url).pathname.split('/').filter(Boolean).pop()!;
  return [...new Set(performances)].map((start) => ({
    id: `${slug}-${start}`,
    title: show.title,
    startDate: parseAsEastern(start.slice(0, 10), `${start.slice(11)}:00`),
    url: `${show.url}#${start}`,
    description,
    imageUrl: show.imageUrl,
    labels: [show.presenter],
  }));
}

// ---------------------------------------------------------------------------
// TuneHatch (One World Brewing's ticketing)
// ---------------------------------------------------------------------------

export interface TuneHatchPage {
  data?: {
    id: string;
    slug: string;
    name: string;
    about?: string | null;
    startsAt: string;
    flyerURL?: string | null;
    private?: boolean | null;
    deletedAt?: string | null;
  }[];
}

export function readTuneHatch(page: TuneHatchPage): RawEvent[] {
  if (!Array.isArray(page.data)) throw new Error('Calendar response has no shows list');
  return page.data
    .filter((show) => !show.private && !show.deletedAt)
    .map((show) => ({
      id: show.id,
      title: show.name,
      startDate: new Date(show.startsAt),
      url: `https://tunehatch.com/shows/${show.slug}`,
      description: show.about ?? undefined,
      imageUrl: show.flyerURL ?? undefined,
    }));
}

// ---------------------------------------------------------------------------
// TurnTable Tickets (Hotel Eve)
// ---------------------------------------------------------------------------

export interface TurnTablePage {
  results?: {
    datetime: string;
    show_id: number;
    show: { name: string; image?: string; price_per_person?: string[]; description?: string };
  }[];
}

/**
 * One row per set; a night's sets become one event, at the first one's time.
 *
 * `timeZone` is the one the venue's account is set to. Hotel Eve's is Central, so its 7 PM show is
 * stored as 7 PM Central. Buyers are shown that clock time, and it is the right one.
 */
export function readTurnTable(page: TurnTablePage, site: string, timeZone: string): RawEvent[] {
  if (!Array.isArray(page.results)) throw new Error('Calendar response has no shows list');
  const nights = new Map<string, { event: RawEvent; sets: Date[] }>();
  for (const { datetime, show_id: showId, show } of page.results) {
    const { day, time } = wallClock(new Date(datetime), timeZone);
    const start = parseAsEastern(day, time);
    const night = nights.get(`${showId}-${day}`);
    if (night) {
      night.sets.push(start);
      continue;
    }
    // "0.00" isn't free: those shows give a cover charge in their description
    const prices = new Set((show.price_per_person ?? []).map(Number));
    const [price] = prices;
    nights.set(`${showId}-${day}`, {
      sets: [start],
      event: {
        id: `${showId}-${day}`,
        title: show.name,
        startDate: start,
        url: `${site}/shows/${showId}/${day}`,
        description: show.description,
        imageUrl: show.image,
        price: prices.size === 1 && price > 0 ? formatPrice(price) : undefined,
      },
    });
  }
  return [...nights.values()].map(({ event, sets }) => {
    sets.sort((a, b) => a.getTime() - b.getTime());
    const times = sets.map((set) =>
      set.toLocaleTimeString('en-US', {
        timeZone: 'America/New_York',
        hour: 'numeric',
        minute: '2-digit',
      })
    );
    return {
      ...event,
      startDate: sets[0],
      description:
        sets.length > 1
          ? `Sets at ${times.join(' and ')}. ${event.description ?? ''}`
          : event.description,
    };
  });
}

// ---------------------------------------------------------------------------
// Tickera (White Horse Black Mountain)
// ---------------------------------------------------------------------------

/** The events block of a WordPress ticket plugin, as its own page loads it. */
export function readTickera(html: string): RawEvent[] {
  const $ = cheerio.load(html);
  const blocks = $('.tc-single-event');
  // It lists months of weekly sessions, so none means the request or the markup changed
  if (blocks.length === 0) throw new Error('No events in the response');
  const events = blocks.toArray().flatMap((block) => {
    const link = $(block).find('h5 a');
    const date = $(block)
      .find('.tc-event-date')
      .text()
      .match(new RegExp(`(${MONTH_NAMES}) (\\d{1,2}), (\\d{4})(?: (\\d{1,2}:\\d{2} [ap]m))?`, 'i'));
    const url = link.attr('href');
    if (!url || !date) return [];
    const time = clockTime(date[4]);
    // Usually only the price: "FREE", "$50", "Donate What You Can."
    const excerpt = $(block).find('.tc-event-excerpt').text().trim();
    return {
      id: new URL(url).pathname.split('/').filter(Boolean).pop()!,
      title: link
        .text()
        .trim()
        // "Open Mic 1/13", "Local Live w/ Jay Brown | 12.21", "Asheville Jazz Orchestra Jan.2027"
        .replace(/[\s:|]+(?:\d{1,2}[./]\d{1,2}|[A-Z][a-z]{2}\.\s?\d{4})$/, ''),
      startDate: parseAsEastern(
        isoDay(Number(date[3]), monthNumber(date[1]), Number(date[2])),
        time
      ),
      timeUnknown: !time,
      url,
      description: excerpt,
      imageUrl: $(block).find('img').attr('src'),
      price: priceFromCost(excerpt),
    };
  });
  if (events.length === 0) throw new Error('Events without dates');
  return events;
}
