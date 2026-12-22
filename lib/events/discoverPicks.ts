import type { SimilarEvent } from '@/lib/events/getEvent';
import { isCampEvent } from '@/lib/utils/eventFilterMatch';
import { hasLoadableEventImage } from '@/lib/utils/eventImages';
import { generateEventSlug } from '@/lib/utils/slugify';
import { formatDateEastern, getDateStringEastern } from '@/lib/utils/timezone';
import { getEventOccurrences, type Top30Candidate } from '@/lib/utils/top30Ranking';
import { venueLine } from '@/lib/utils/venueName';

/** One event suggested on another event's page. */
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

type SimilarCandidate = Pick<
  SimilarEvent,
  | 'id'
  | 'title'
  | 'startDate'
  | 'source'
  | 'tags'
  | 'location'
  | 'organizer'
  | 'imageUrl'
  | 'score'
  | 'similarity'
>;

const MAX_PICKS = 3;
/** How many of the closest events count as similar enough to swap for a better-rated one */
const SIMILAR_TITLES = 25;
const SOON_MS = 30 * 24 * 60 * 60 * 1000;

const titleKey = (title: string) => title.toLowerCase().replace(/\s+/g, ' ').trim();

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
const isListed = (event: SimilarCandidate) =>
  !isCampEvent(event) && !/online|virtual/i.test(event.location ?? '');

/** With the venue, since two bars' "Open Mic" are different events */
const seriesKey = (event: SimilarCandidate) => `${titleKey(event.title)}|${venueLine(event)}`;

/** A weekly event is one candidate: as similar as its closest date, on its soonest one. */
function soonestPerSeries(similar: SimilarCandidate[]): SimilarCandidate[] {
  const bySeries = new Map<string, SimilarCandidate>();
  for (const event of [...similar].sort((a, b) => a.startDate.localeCompare(b.startDate))) {
    const key = seriesKey(event);
    const soonest = bySeries.get(key);
    if (!soonest) bySeries.set(key, { ...event });
    else soonest.similarity = Math.max(soonest.similarity, event.similarity);
  }
  return [...bySeries.values()].sort((a, b) => b.similarity - a.similarity);
}

/**
 * Up to three events for someone who came for one event: the most similar one, a similar one we
 * rate higher in the next 30 days, and the best of the next 30 days. When nothing similar fits one
 * of the first two, the Top 30 fills the space.
 */
export function pickDiscoverEvents({
  eventId,
  upcomingTitle,
  similar,
  top30,
  now = new Date(),
}: {
  eventId: string;
  /**
   * The viewed event's title while it's still coming up. Its other dates are then no suggestion,
   * though for an event that's over the next one is the best there is.
   */
  upcomingTitle?: string;
  /** Upcoming events only */
  similar: SimilarCandidate[];
  /** In rank order */
  top30: Top30Candidate[];
  now?: Date;
}): DiscoverPick[] {
  const picks: DiscoverPick[] = [];
  const isViewed = (title: string) =>
    upcomingTitle !== undefined && titleKey(title) === titleKey(upcomingTitle);
  const candidates = soonestPerSeries(
    similar.filter((event) => event.id !== eventId && !isViewed(event.title) && isListed(event))
  );

  const closest = candidates[0];
  if (closest) picks.push(toPick('Most like this one', closest, new Date(closest.startDate)));

  const better = candidates
    .slice(1, SIMILAR_TITLES)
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
  if (better) {
    // An organizer shares their upcoming event's page, so it doesn't call another one better
    const reason =
      upcomingTitle === undefined ? 'Similar, but rated higher' : 'You might also like';
    picks.push(toPick(reason, better, new Date(better.startDate)));
  }

  for (const [index, event] of top30.entries()) {
    if (picks.length >= MAX_PICKS) break;
    if (isViewed(event.title)) continue;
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

/** The similar events the card doesn't already suggest, on any of their dates */
export function withoutPicks<T extends SimilarCandidate>(similar: T[], picks: DiscoverPick[]): T[] {
  const ids = new Set(picks.map((pick) => pick.id));
  const suggested = new Set(similar.filter((event) => ids.has(event.id)).map(seriesKey));
  return similar.filter((event) => !suggested.has(seriesKey(event)));
}
