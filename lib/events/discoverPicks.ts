import { isCampEvent } from '@/lib/utils/eventFilterMatch';
import { hasLoadableEventImage } from '@/lib/utils/eventImages';
import { getZipFromCity, KNOWN_CITIES } from '@/lib/utils/geo';
import { generateEventSlug } from '@/lib/utils/slugify';
import { formatDateEastern, getDateStringEastern } from '@/lib/utils/timezone';
import { getEventOccurrences, type Top30Candidate } from '@/lib/utils/top30Ranking';
import { venueLine } from '@/lib/utils/venueName';

/** One event suggested on the page of an event whose date has passed. */
export interface DiscoverPick {
  id: string;
  /** Why it's here, shown above its title */
  reason: string;
  title: string;
  /** "Sat, Dec 26" */
  date: string;
  /** Empty when the listing names no place */
  venue: string;
  /** Null when there is no picture of its own that loads here */
  imageUrl: string | null;
  href: string;
}

/** An upcoming event similar to the one viewed (getSimilarEvents) */
export interface SimilarCandidate {
  id: string;
  title: string;
  startDate: string;
  source: string;
  tags: string[] | null;
  location: string | null;
  organizer: string | null;
  imageUrl: string | null;
  score: number | null;
  similarity: number;
}

/** The same event on a later date */
export type NextDate = Omit<SimilarCandidate, 'startDate' | 'similarity'> & { startDate: Date };

const MAX_PICKS = 3;
/** How many of the closest events count as similar enough to swap for a better-rated one */
const SIMILAR_TITLES = 25;
const SOON_MS = 30 * 24 * 60 * 60 * 1000;

const titleKey = (title: string) => title.toLowerCase().replace(/\s+/g, ' ').trim();

const STREET_WORDS: Record<string, string> = {
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
  street: 'st',
  avenue: 'ave',
  road: 'rd',
  drive: 'dr',
};

/** "101 n main st" from "City Arts, 101 North Main Street #4, Asheville, NC"; empty without one */
function streetKey(location: string | null | undefined): string {
  const parts = (location ?? '').split(/[,|]/).map((part) =>
    part
      .toLowerCase()
      .replace(/#\S+/g, '')
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
      .map((word) => STREET_WORDS[word] ?? word)
      .join(' ')
  );
  // A number and then a word, which "NC 28801" isn't
  return [...new Set(parts.filter((part) => /\d\S* [a-z]/.test(part)))].join(', ');
}

/** What a listing says in place of a name */
export const NO_NAME = /^(unknown|none|n\/?a|tb[ad])?$/;

/** Whether a location says more than a town, like "Asheville, NC 28801" */
const namesPlace = (location: string | null | undefined) =>
  (location ?? '').split(/[,|]/).some((part) => {
    const name = part
      .toLowerCase()
      .replace(/\b(nc|north carolina|usa?|united states|\d{5}(-\d{4})?)\b/g, '')
      .trim()
      .replace(/^(downtown|north|south|east|west)\b\s*/, '');
    const isTown =
      getZipFromCity(name) !== undefined || KNOWN_CITIES.some((c) => c.toLowerCase() === name);
    return !isTown && !NO_NAME.test(name);
  });

/**
 * The same for every date of one event: its title and venue, whatever their case and spacing.
 * With the street, since one organizer's "Open Mic" can run at two addresses. A listing without
 * its street doesn't match one that has it. A town alone is no venue, since it has many an "Open
 * Mic", so there the organizer has to match too. Null when a listing has none of these: nothing
 * says which event it is, so it's the same as no other.
 */
export function sameEventKey(event: {
  title: string;
  location?: string | null;
  organizer?: string | null;
}): string | null {
  const key = [titleKey(event.title), titleKey(venueLine(event)), streetKey(event.location)];
  if (!namesPlace(event.location)) {
    const organizer = titleKey(event.organizer ?? '');
    if (NO_NAME.test(organizer)) return null;
    key.push(organizer);
  }
  return key.join('|');
}

function toPick(
  reason: string,
  event: Pick<Top30Candidate, 'id' | 'title' | 'location' | 'organizer' | 'imageUrl'>,
  startDate: Date
): DiscoverPick {
  return {
    id: event.id,
    reason,
    title: event.title,
    date: formatDateEastern(startDate, { weekday: 'short', month: 'short', day: 'numeric' }),
    // venueLine calls an event with neither "Online"
    venue: event.location || event.organizer ? venueLine(event) : '',
    imageUrl: hasLoadableEventImage(event.imageUrl) ? event.imageUrl : null,
    href: `/events/${generateEventSlug(event.title, startDate, event.id)}`,
  };
}

/** Online events and camps are off the site's lists, so they aren't suggested either. */
export const isListed = (event: Pick<SimilarCandidate, 'source' | 'tags' | 'location'>) =>
  !isCampEvent(event) && !/online|virtual/i.test(event.location ?? '');

/** A weekly event is one candidate: as similar as its closest date, on its soonest one. */
function soonestPerSeries(similar: SimilarCandidate[]): SimilarCandidate[] {
  const bySeries = new Map<string, SimilarCandidate>();
  for (const event of [...similar].sort((a, b) => a.startDate.localeCompare(b.startDate))) {
    const key = sameEventKey(event) ?? event.id;
    const soonest = bySeries.get(key);
    if (!soonest) bySeries.set(key, { ...event });
    else soonest.similarity = Math.max(soonest.similarity, event.similarity);
  }
  return [...bySeries.values()].sort((a, b) => b.similarity - a.similarity);
}

/**
 * Up to three events for someone who came for one that's over: its own next date or else the most
 * similar one, a similar one we rate higher in the next 30 days, and the best of the next 30 days.
 * When nothing similar fits one of the first two, the Top 30 fills the space.
 */
export function pickDiscoverEvents({
  eventId,
  similar,
  top30,
  now = new Date(),
  next,
}: {
  eventId: string;
  /** Upcoming events only */
  similar: SimilarCandidate[];
  /** In rank order */
  top30: Top30Candidate[];
  now?: Date;
  /** The next date of the event the visitor came for (getNextDate) */
  next?: NextDate | null;
}): DiscoverPick[] {
  const picks: DiscoverPick[] = [];
  const candidates = soonestPerSeries(
    similar.filter((event) => event.id !== eventId && isListed(event))
  );

  const closest = next ?? candidates[0];
  if (closest) {
    const reason = next ? 'Next one' : 'Most like this one';
    picks.push(toPick(reason, closest, new Date(closest.startDate)));
  }

  const better = candidates
    .slice(0, SIMILAR_TITLES)
    .filter(
      (event) =>
        titleKey(event.title) !== titleKey(closest.title) &&
        // An event waiting for its score can't be compared
        event.score !== null &&
        closest.score !== null &&
        event.score > closest.score &&
        // The best-rated match is often a festival months away, no use to someone looking now
        new Date(event.startDate).getTime() - now.getTime() <= SOON_MS
    )
    // Stable, so the more similar of two equal scores wins
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
  if (better) picks.push(toPick('Similar, but rated higher', better, new Date(better.startDate)));

  for (const [index, event] of top30.entries()) {
    if (picks.length >= MAX_PICKS) break;
    const dates = getEventOccurrences(event);
    if (dates.some(({ id }) => id === eventId || picks.some((pick) => pick.id === id))) continue;
    if (picks.some((pick) => titleKey(pick.title) === titleKey(event.title))) continue;
    // The list runs from the start of today, so its first dates may have begun
    const next = dates.find(({ startDate, timeUnknown }) =>
      timeUnknown ? getDateStringEastern(startDate) >= getDateStringEastern(now) : startDate >= now
    );
    if (!next) continue;
    picks.push(
      toPick(`#${index + 1} in the next 30 days`, { ...event, id: next.id }, next.startDate)
    );
  }

  return picks;
}
