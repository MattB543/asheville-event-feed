import type { SimilarEvent } from '@/lib/events/getEvent';
import { isCampEvent } from '@/lib/utils/eventFilterMatch';
import { hasLoadableEventImage } from '@/lib/utils/eventImages';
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

/** The same for every date of one event: its title and venue, whatever their case and spacing */
export const sameEventKey = (event: {
  title: string;
  location?: string | null;
  organizer?: string | null;
}) => `${titleKey(event.title)}|${titleKey(venueLine(event))}`;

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

/** A weekly event is one candidate: as similar as its closest date, on its soonest one. */
function soonestPerSeries(similar: SimilarCandidate[]): SimilarCandidate[] {
  const bySeries = new Map<string, SimilarCandidate>();
  for (const event of [...similar].sort((a, b) => a.startDate.localeCompare(b.startDate))) {
    // With the venue, since two bars' "Open Mic" are different events
    const key = `${titleKey(event.title)}|${venueLine(event)}`;
    const soonest = bySeries.get(key);
    if (!soonest) bySeries.set(key, { ...event });
    else soonest.similarity = Math.max(soonest.similarity, event.similarity);
  }
  return [...bySeries.values()].sort((a, b) => b.similarity - a.similarity);
}

/**
 * Up to three events for someone who came for one that's over: the most similar one, a similar
 * one we rate higher in the next 30 days, and the best of the next 30 days. When nothing similar
 * fits one of the first two, the Top 30 fills the space.
 */
export function pickDiscoverEvents({
  eventId,
  similar,
  top30,
  now = new Date(),
  viewed,
}: {
  eventId: string;
  /** Upcoming events only */
  similar: SimilarCandidate[];
  /** In rank order */
  top30: Top30Candidate[];
  now?: Date;
  /** The event the visitor came for: its own next date, if it has one, takes the first place */
  viewed?: Pick<Top30Candidate, 'title' | 'location' | 'organizer' | 'startDate'>;
}): DiscoverPick[] {
  const picks: DiscoverPick[] = [];
  const candidates = soonestPerSeries(
    similar.filter((event) => event.id !== eventId && isListed(event))
  );

  const next =
    viewed &&
    candidates
      .filter(
        (event) =>
          sameEventKey(event) === sameEventKey(viewed) &&
          new Date(event.startDate) > new Date(viewed.startDate)
      )
      .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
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
