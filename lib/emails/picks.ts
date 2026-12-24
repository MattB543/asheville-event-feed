/**
 * The Thursday email's picks, six a day from Friday to Sunday, chosen by code from the Top 30
 * rankings.
 */

import type { DbEvent } from '@/lib/db/queries/events';
import { addDaysToDateString } from '@/lib/utils/dateFilters';
import { parsePublicOfferPrice } from '@/lib/utils/publicEventPrice';
import { formatDateEastern, getDateStringEastern, parseAsEastern } from '@/lib/utils/timezone';
import { eventPlaceKey, titleKey } from './match';

const PICKS_PER_LIST = 2; // Each day, from each of the three rankings
export const PICKS_PER_DAY = 3 * PICKS_PER_LIST;
const MIN_PICKS = 3; // Fewer isn't worth an email

/** The rankings the picks are drawn from, each best first. */
export interface Rankings {
  overall: DbEvent[];
  social: DbEvent[];
  weird: DbEvent[];
  /** The best of the saved "Meet people" ranking, which is about how well an event suits coming alone */
  goodAlone: ReadonlySet<string>;
}

export interface ThursdayPick {
  event: DbEvent;
  free: boolean;
  goodAlone: boolean;
}

/** The next Thursday email's date (Eastern): today until today's has gone out at 11:30 UTC. */
export function nextIssueDate(now = new Date()): string {
  const today = getDateStringEastern(now);
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const ahead = (4 - weekday + 7) % 7;
  const sentToday = ahead === 0 && now >= new Date(`${today}T11:30:00Z`);
  return addDaysToDateString(today, sentToday ? 7 : ahead);
}

/** The days an issue covers: that Friday, Saturday and Sunday. */
const issueDays = (issueDate: string) =>
  [1, 2, 3].map((days) => addDaysToDateString(issueDate, days));

/** From the start of its Friday to the end of its Sunday. */
export function issueWindow(issueDate: string): { start: Date; end: Date } {
  const [friday, , sunday] = issueDays(issueDate);
  return { start: parseAsEastern(friday, '00:00:00'), end: parseAsEastern(sunday, '23:59:59') };
}

const LOOKS_OFF = /cancel|postpone|reschedul|sold[\s-]?out|\btba\b|\btbd\b/i;
// Said outright, or in the first words ("CANCELLED due to weather"). A refund policy further down isn't
const CALLED_OFF =
  /^[\s\S]{0,60}\b(?:cancell?ed|postponed)\b|\b(?:has been|is|was) (?:cancell?ed|postponed)\b/i;

/**
 * Events we can stand behind: the listing says when it starts and where (a town isn't enough), and
 * nothing about it looks called off.
 */
export function canStandBehind(event: DbEvent): boolean {
  const description = event.description?.trim() ?? '';
  const midnight =
    formatDateEastern(event.startDate, { hour: 'numeric', hourCycle: 'h23' }) === '00';
  return (
    !event.timeUnknown &&
    !midnight &&
    event.source !== 'POSTER' &&
    !LOOKS_OFF.test(event.title) &&
    !CALLED_OFF.test(description) &&
    !CALLED_OFF.test(event.aiSummary?.trim() ?? '') &&
    // By its location alone, since that is what the email shows
    eventPlaceKey({ title: '', location: event.location }) !== null
  );
}

/**
 * The best of each day, Friday to Sunday: two from each ranking, overall first. One that is in already,
 * under any ranking or day, gives its place to the next in that ranking. Shown by start time, then by
 * title, so an issue's two runs show the same order. None at all when fewer than three qualify. `chosen` is this issue's picks once it has started going out: then it is
 * those, whatever the rankings say by now.
 */
export function pickThursday(
  rankings: Rankings,
  issueDate: string,
  skip: { ids: ReadonlySet<string>; titles: ReadonlySet<string> },
  chosen?: ReadonlySet<string>
): ThursdayPick[] {
  const lists = [rankings.overall, rankings.weird, rankings.social].map((list) =>
    list.filter(
      (event) =>
        (!chosen || chosen.has(event.id)) &&
        !skip.ids.has(event.id) &&
        !skip.titles.has(titleKey(event.title)) &&
        canStandBehind(event)
    )
  );
  const picked = new Map<string, DbEvent>(); // By title
  for (const day of issueDays(issueDate)) {
    for (const list of lists) {
      let left = chosen ? Infinity : PICKS_PER_LIST;
      for (const event of list) {
        if (left === 0) break;
        const key = titleKey(event.title);
        if (picked.has(key) || getDateStringEastern(event.startDate) !== day) continue;
        picked.set(key, event);
        left -= 1;
      }
    }
  }
  if (picked.size < MIN_PICKS) return [];

  return [...picked.values()]
    .sort((a, b) => a.startDate.getTime() - b.startDate.getTime() || a.title.localeCompare(b.title))
    .map((event) => ({
      event,
      free: parsePublicOfferPrice(event.price) === '0',
      goodAlone: rankings.goodAlone.has(event.id),
    }));
}
