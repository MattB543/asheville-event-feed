/**
 * The Thursday email's five picks, from Thursday night to Sunday, chosen by code from the saved
 * Top 30 rankings.
 */

import { TAG_CATEGORIES } from '@/lib/config/tagCategories';
import type { DbEvent } from '@/lib/db/queries/events';
import { addDaysToDateString } from '@/lib/utils/dateFilters';
import { parsePublicOfferPrice } from '@/lib/utils/publicEventPrice';
import { formatDateEastern, getDateStringEastern, parseAsEastern } from '@/lib/utils/timezone';
import { eventPlaceKey, titleKey } from './match';
import { eventVenueKey } from './place';

export const PICK_COUNT = 5;
const MIN_PICKS = 3; // Fewer isn't worth an email
const MAX_MUSIC = 2;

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

/** Thursday 5 PM to the end of Sunday. */
export function issueWindow(issueDate: string): { start: Date; end: Date } {
  return {
    start: parseAsEastern(issueDate, '17:00:00'),
    end: parseAsEastern(addDaysToDateString(issueDate, 3), '23:59:59'),
  };
}

const LOOKS_OFF = /cancel|postpone|reschedul|sold[\s-]?out|\btba\b|\btbd\b/i;
// Said outright, or in the first words ("CANCELLED due to weather"). A refund policy further down isn't
const CALLED_OFF =
  /^[\s\S]{0,60}\b(?:cancell?ed|postponed)\b|\b(?:has been|is|was) (?:cancell?ed|postponed)\b/i;

/**
 * Events we can stand behind: the listing itself says what it is, when it starts and where (a town
 * isn't enough), and nothing about it looks called off. The AI's summary doesn't count as a
 * description.
 */
export function canStandBehind(event: DbEvent): boolean {
  const description = event.description?.trim() ?? '';
  const midnight =
    formatDateEastern(event.startDate, { hour: 'numeric', hourCycle: 'h23' }) === '00';
  return (
    description.length >= 80 &&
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

function mainTag(event: DbEvent): string | undefined {
  const tags: readonly string[] = event.tags ?? [];
  // Every known tag except the ones that say who it's for
  return TAG_CATEGORIES.filter((category) => category.name !== 'Audience/Social')
    .flatMap((category): readonly string[] => category.tags)
    .find((tag) => tags.includes(tag));
}

/**
 * Up to five picks, taking turns between the three rankings so it isn't five concerts: at most two
 * with live music, one per venue, and one per kind of event while there is a choice. Shown in date order. None
 * at all when fewer than three qualify. `chosen` is this issue's picks once it has started going
 * out: then nothing else gets in.
 */
export function pickThursday(
  rankings: Rankings,
  issueDate: string,
  skip: { ids: ReadonlySet<string>; titles: ReadonlySet<string> },
  chosen?: ReadonlySet<string>
): ThursdayPick[] {
  const { start, end } = issueWindow(issueDate);
  const usable = (event: DbEvent) =>
    event.startDate >= start &&
    event.startDate <= end &&
    (!chosen || chosen.has(event.id)) &&
    !skip.ids.has(event.id) &&
    !skip.titles.has(titleKey(event.title)) &&
    canStandBehind(event);
  const lists = [rankings.overall, rankings.social, rankings.weird].map((list) =>
    list.filter(usable)
  );
  const picked: DbEvent[] = [];

  const fits = (event: DbEvent, strict: boolean) => {
    const venue = eventVenueKey(event);
    const music = event.tags?.includes('Live Music') ?? false;
    const tag = mainTag(event);
    return (
      picked.every(
        (other) =>
          other.id !== event.id &&
          titleKey(other.title) !== titleKey(event.title) &&
          (!venue || eventVenueKey(other) !== venue) &&
          (!strict || !tag || mainTag(other) !== tag)
      ) &&
      !(music && picked.filter((other) => other.tags?.includes('Live Music')).length >= MAX_MUSIC)
    );
  };
  // First with every pick a different kind of event, then filling what's left
  for (const strict of [true, false]) {
    for (let turn = 0, misses = 0; picked.length < PICK_COUNT && misses < lists.length; turn++) {
      const next = lists[turn % lists.length].find((event) => fits(event, strict));
      if (next) picked.push(next);
      misses = next ? 0 : misses + 1;
    }
  }
  if (picked.length < MIN_PICKS) return [];

  return picked
    .sort((a, b) => a.startDate.getTime() - b.startDate.getTime())
    .map((event) => ({
      event,
      free: parsePublicOfferPrice(event.price) === '0',
      goodAlone: rankings.goodAlone.has(event.id),
    }));
}
