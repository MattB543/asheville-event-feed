/**
 * Venues whose truck schedule is a page of their own making, one parser each. A parser throws when
 * the part it reads is missing, so a redesign never looks like "no trucks".
 */

import { FOOD_TRUCKS } from '../directory';
import { addDays, weekdayOf } from '../hours';
import { truckMatcher } from '../match';
import type { RawStop } from '../types';
import { readSpotHopper } from './calendarFeeds';
import {
  htmlLines,
  isoDate,
  monthNumber,
  nearestDate,
  timeRange,
  WEEKDAY,
  weekdayNumber,
} from './parse';

const NO_TIMES = { start: null, end: null };

/** The part of a page after `from`, up to the next `to`; throws when `from` isn't there. */
function section(html: string, from: RegExp, to: RegExp): string {
  const match = from.exec(html);
  if (!match) throw new Error(`The schedule is not on the page (${from.source})`);
  const rest = html.slice(match.index + match[0].length);
  const end = rest.search(to);
  return end < 0 ? rest : rest.slice(0, end);
}

/** The text inside the first <p> or <span> that matches, or ''. */
function textOf(html: string, tag: RegExp): string {
  const match = tag.exec(html);
  if (!match) return '';
  const [inside] = html.slice(match.index + match[0].length).split(/<\/(?:p|span)>/);
  return htmlLines(inside)[0] ?? '';
}

/** Whistle Hop: a JSON file. Entry ids are reused and can name another truck: only titles count. */
export function readWhistleHop(json: string): RawStop[] {
  const events = JSON.parse(json) as { type: string; title: string; date: string; time?: string }[];
  // The file keeps past months, so it is never without trucks
  if (!Array.isArray(events) || !events.some((event) => event.type === 'food-truck')) {
    throw new Error('No food-truck entries in the events file');
  }
  return events
    .filter((event) => event.type === 'food-truck')
    .map(({ title, date, time }) => ({ truckName: title, date, ...timeRange(time ?? '') }));
}

/** New Belgium: a carousel of dated slides, between one for events and one of photos. */
export function readNewBelgium(html: string): RawStop[] {
  const trucks = section(html, /upcoming food trucks/i, /carousel__inner/);
  const slides = trucks.split(/<li\b[^>]*glide__slide/i).slice(1);
  if (slides.length === 0 && /\d, \d{4}/.test(trucks)) throw new Error('No slides could be read');
  return slides.map((slide) => {
    const date = textOf(slide, /<p class="date\b[^>]*>/).match(/(\w+) (\d{1,2}), (\d{4})/);
    const day = date && isoDate(Number(date[3]), monthNumber(date[1]), Number(date[2]));
    const truckName = textOf(slide, /<p class="[^"]*\bheader-title\b[^>]*>/);
    if (!day || !truckName) throw new Error('A food truck slide has no readable date or name');
    return { truckName, date: day, ...NO_TIMES };
  });
}

/**
 * Southern Appalachian: one month of its calendar. Truck entries end in "Food Truck"; the rare one
 * that doesn't ("EJ's Soul Food & Vegan") can't be told from a band and is missed.
 */
export function readSouthernAppalachian(html: string, month: string): RawStop[] {
  const shown = [...html.matchAll(/<option value='(\d+)' selected/g)].map((match) => match[1]);
  if (shown.reverse().join('-') !== month) {
    throw new Error(`Asked for ${month}, got a calendar for "${shown.join('-')}"`);
  }
  // Each event sits in a <div id='event_15039-3'>, ending in the day of the month
  const events = [
    ...html.matchAll(/<div id='event_\d+-(\d{1,2})'[^>]*>\s*<a href="([^"]+)">([\s\S]*?)<\/a>/g),
  ];
  if (events.length === 0 && /food truck\s*</i.test(html))
    throw new Error('No events could be read');
  return events
    .filter(([, , , title]) => /food truck\s*$/i.test(title))
    .map(([, day, url, title]) => ({
      truckName: title,
      date: `${month}-${day.padStart(2, '0')}`,
      ...NO_TIMES,
      url,
    }));
}

interface DatedDay {
  date: string;
  text: string;
  below: string[];
}

/** "Thursday 12/17: whatever follows", with the lines under it. Null when there are no such lines. */
function datedDays(lines: string[], today: string): DatedDay[] | null {
  const heading = new RegExp(`^(${WEEKDAY})\\s*(?:(\\d{1,2})/(\\d{1,2}))?\\s*:\\s*(.*)$`, 'i');
  const days: DatedDay[] = [];
  let headings = 0;
  let current: DatedDay | null = null;
  for (const line of lines) {
    const match = line.trim().match(heading);
    if (!match) {
      current?.below.push(line.trim());
      continue;
    }
    headings++;
    const [, weekday, month, day, text] = match;
    // Skipped: no date ("Friday: CLOSED"), or one that isn't that weekday, so one of them is wrong
    const date = month ? nearestDate(Number(month), Number(day), today, weekday) : null;
    current = date ? { date, text, below: [] } : null;
    if (current) days.push(current);
  }
  return headings > 0 ? days : null;
}

/** Turgua: the links to its weekly schedule posts. */
export function findTurguaPosts(html: string): string[] {
  const list = section(html, /<!--fwp-loop-->/, /facetwp-pager/);
  const links = [...list.matchAll(/<a href="([^"]+)"[^>]*event_type-food-trucks/g)];
  if (links.length === 0 && /<a\b/.test(list) && !/nothing coming up/i.test(list))
    throw new Error('No food truck posts in the list');
  return links.map((match) => match[1]);
}

/**
 * The weekly posts, "Monday 12/14: MAIZ Y AMOR". The hours on them are the taproom's. One can be
 * a holiday notice or only a flyer, so a post without days is skipped unless they all are.
 */
export function readTurguaPosts(posts: { url: string; html: string }[], today: string): RawStop[] {
  const dated = posts.flatMap(({ url, html }) => {
    const days = datedDays(htmlLines(html), today);
    return days
      ? [days.map(({ date, text }) => ({ truckName: text, date, ...NO_TIMES, url }))]
      : [];
  });
  if (posts.length > 0 && dated.length === 0) throw new Error('No days on the schedule posts');
  return dated.flat();
}

const matchTruck = truckMatcher(FOOD_TRUCKS);

/** "El Bodegon & Delish" is two trucks, but "Mac & Cheese Hound" is one. Only commas part unknown ones. */
function splitTrucks(text: string): string[] {
  const parts = text.split(/\s*(,|&|\band\b)\s*/i);
  for (let size = parts.length; size > 0; size -= 2) {
    for (let i = 0; i + size <= parts.length; i += 2) {
      const name = parts.slice(i, i + size).join(' ');
      if (!matchTruck(name)) continue;
      const rest = [parts.slice(0, Math.max(i - 1, 0)), parts.slice(i + size + 1)];
      return [name, ...rest.flatMap((words) => splitTrucks(words.join(' ')))];
    }
  }
  return text.split(/\s*,\s*/).filter(Boolean);
}

/** Sideways: a Square site, with its text in the page's state as Quill documents. */
export function readSideways(html: string, today: string): RawStop[] {
  const state = html.match(/window\.__BOOTSTRAP_STATE__ = (\{.*\});?\s*$/m);
  if (!state) throw new Error('The page has no embedded state');
  const lines: string[] = [];
  const collect = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const { ops } = node as { ops?: { insert?: unknown }[] };
    if (Array.isArray(ops)) {
      const text = ops.map(({ insert }) => (typeof insert === 'string' ? insert : '')).join('');
      lines.push(...text.split('\n'));
    }
    Object.values(node).forEach(collect);
  };
  collect(JSON.parse(state[1]));

  const days = datedDays(lines, today);
  if (!days) throw new Error('No days on the schedule page');
  const text = lines.join('\n');
  if (/food truck/i.test(text) && !/^\s*food trucks?\s*:|:\s*food trucks?\s*:/im.test(text)) {
    throw new Error('No food truck lines could be read');
  }
  return days.flatMap(({ date, text, below }) =>
    [text, ...below].flatMap((line) => {
      const truck = line.match(/^food truck(s?)\s*:\s*(.*)$/i);
      if (!truck) return [];
      const names = truck[1] ? splitTrucks(truck[2]) : [truck[2]];
      return names.map((truckName) => ({ truckName, date, ...NO_TIMES }));
    })
  );
}

/** Lookout: a SpotHopper calendar with trivia and music in it too. */
export function readLookout(html: string): RawStop[] {
  const cards = html
    .split(/class="day-card/)[0]
    .split(/<div[^>]*class="event-calendar-card/)
    .slice(1);
  if (cards.length === 0) throw new Error('The calendar is not on the page');
  // An event's description says it is a food truck, except for a one-off "Lunch with Zap Street Thai!"
  const trucks = new Set(
    cards
      .filter((card) => /food truck|lunch with/i.test(card))
      .map((card) => card.match(/data-event-id="(\d+)"/)?.[1])
  );
  return readSpotHopper(html)
    .filter(({ eventId }) => trucks.has(eventId))
    .map(({ title, date, start, end }) => ({
      // "Mehfil Indian Mondays", "Zap! Thai Street food at Lookout"
      truckName: title.replace(
        new RegExp(`^lunch with\\s+|\\s+(?:at lookout\\b.*|${WEEKDAY}s?)$|!$`, 'gi'),
        ''
      ),
      date,
      start,
      end,
    }));
}

/** Burning Blush: "Dec 21st - Dec 27th", then "Monday - Beefie Boys" and so on. */
export function readBurningBlush(html: string, today: string): RawStop[] {
  const lines = htmlLines(section(html, /modal-heading">Food Trucks<\/h3>/, /"modal-header"/));
  const week = lines
    .join('\n')
    .match(/^([a-z]{3,9})\.? (\d{1,2})[a-z]* ?[–—-] ?(?:([a-z]{3,9})\.? )?(\d{1,2})/im);
  // A holiday week can be a short one: "Dec 26th - Dec 27th"
  const first = week && nearestDate(monthNumber(week[1]), Number(week[2]), today);
  const last = week && nearestDate(monthNumber(week[3] ?? week[1]), Number(week[4]), today);
  const stops = lines.flatMap((line) => {
    const day = line.match(new RegExp(`^(${WEEKDAY})\\s*[–—-]\\s*(.*)$`, 'i'));
    if (!day || !first || !last) return [];
    const date = addDays(first, (weekdayNumber(day[1]) - weekdayOf(first) + 7) % 7);
    return date > last ? [] : [{ truckName: day[2], date, ...NO_TIMES }];
  });
  if (stops.length === 0) throw new Error('No Monday-to-Sunday list on the page');
  return stops;
}

/** Diatribe: a table of days that mixes trucks with trivia. Trucks are bold links, or say so. */
export function readDiatribe(html: string, today: string): RawStop[] {
  // Old rows stay on the page as comments
  const rows = section(html.replace(/<!--[\s\S]*?-->/g, ''), />Calendar<\/h1>/, /<\/table>/)
    .split(/<tr\b[^>]*>/)
    .slice(1);
  if (rows.length === 0) throw new Error('The calendar has no rows');
  return rows.flatMap((row) => {
    const [when, what = ''] = row.split('</td>');
    const day = htmlLines(when)
      .join(' ')
      .match(new RegExp(`(${WEEKDAY}), ([a-z]+)\\.? (\\d{1,2})`, 'i'));
    if (!day) throw new Error('A calendar row has no readable date');
    const date = nearestDate(monthNumber(day[2]), Number(day[3]), today, day[1]);
    if (!date) return [];
    return what
      .split(/<\/?br\b[^>]*>/i)
      .filter((line) => /<b>\s*<a\b/i.test(line) || /food\s?truck/i.test(line))
      .map((line) => {
        const text = htmlLines(line).join(' ');
        return {
          // The name ends where the hours start
          truckName: text.replace(/,?\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*[–—-]\s*\d.*$/i, ''),
          date,
          ...timeRange(text),
        };
      });
  });
}

/** Haywood Community College: a semester's table, "February 11 | Roam Coffee *9am-12pm*". */
export function readHaywoodCollege(html: string): RawStop[] {
  const schedule = section(html, /Bobcat Bites Schedule/, /<\/table>/);
  const year = schedule.match(/(?:Spring|Summer|Fall) Semester (\d{4})/)?.[1];
  const rows = schedule.split(/<tr\b[^>]*>/).slice(1);
  if (!year || rows.length === 0) throw new Error('No semester schedule on the page');
  // "from 11:00am to 2:00pm unless otherwise stated"
  const usual = timeRange(html.match(/from [^<]{0,40}unless otherwise/)?.[0] ?? '');
  return rows.map((row) => {
    const [when = '', truck = ''] = htmlLines(row);
    const day = when.match(/^([a-z]+) (\d{1,2})$/i);
    const date = day && isoDate(Number(year), monthNumber(day[1]), Number(day[2]));
    if (!date) throw new Error(`Unreadable schedule row: "${when}"`);
    const own = timeRange(truck);
    return { truckName: truck.replace(/\*.*\*/, ''), date, ...(own.start ? own : usual) };
  });
}
