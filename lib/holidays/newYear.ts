import extra from '@/data/new-years/2027.json';
import edits from '@/data/new-years/2027-feed.json';
import { nextImageSrc } from '@/lib/utils/eventImages';
import { extractCity } from '@/lib/utils/geo';
import { formatDateEastern, getDateStringEastern, parseAsEastern } from '@/lib/utils/timezone';
import { normalizeName, venueFor } from '@/lib/utils/venueName';
import type { HolidayEvent } from './events';
import { eventHref } from './format';

type Listing = {
  date: string;
  time: string | null;
  title: string;
  venue: string;
  town: string;
  price: string | null;
  summary: string | null;
  tags: string[];
  url: string;
  pick?: number;
  why?: string;
  art?: string;
  reserve?: boolean;
};

const reviewed: Record<string, Partial<Listing> & { exclude?: string }> = edits;

export type GuideEvent = Listing & {
  id: string | null;
  href: string;
  image: string | null;
  dayLabel: string;
  timeLabel: string;
};

function formatListing(listing: Listing, event?: HolidayEvent): GuideEvent {
  const start = parseAsEastern(listing.date, listing.time ?? '12:00');
  return {
    ...listing,
    id: event?.id ?? null,
    href: event ? eventHref(event) : listing.url,
    image: nextImageSrc(event?.imageUrl ?? null),
    dayLabel: formatDateEastern(start, { weekday: 'short', month: 'short', day: 'numeric' }),
    timeLabel: listing.time
      ? formatDateEastern(start, { hour: 'numeric', minute: '2-digit' })
      : 'Time TBA',
  };
}

function fromFeed(e: HolidayEvent): Listing {
  const tags = e.tags ?? [];
  return {
    date: getDateStringEastern(e.startDate),
    time: e.timeUnknown
      ? null
      : formatDateEastern(e.startDate, { hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }),
    title: e.title.trim(),
    venue: venueFor(e, '') || e.location || 'Venue TBA',
    town: extractCity(e.location) ?? '',
    price: e.price && !/^(unknown|\$)$/i.test(e.price) ? e.price : null,
    summary: e.aiSummary,
    tags: [
      ...tags,
      ...(tags.includes('Dining') ? ['Food & Drink'] : []),
      ...(tags.some((t) => ['Dance', 'Nightlife'].includes(t)) && !tags.includes('Comedy')
        ? ['Party']
        : []),
      ...(tags.some((t) => ['Meditation', 'Spiritual'].includes(t)) ? ['Wellness'] : []),
    ],
    url: e.url,
    ...reviewed[e.id],
  };
}

// Event URLs can be shared by several sessions or a town-wide calendar.
// Let the live listing (and its moderation) win when a new scrape catches up.
function matches(a: Listing, b: Listing) {
  return (
    a.date === b.date &&
    a.time === b.time &&
    ((a.url === b.url && a.town === b.town) ||
      (normalizeName(a.venue) === normalizeName(b.venue) && a.town === b.town))
  );
}

export function newYearGuide(
  events: HolidayEvent[],
  from: string,
  through: string,
  hidden: HolidayEvent[] = [],
  addedIds: string[] = []
): GuideEvent[] {
  const guide = events
    .filter((e) => !reviewed[e.id]?.exclude || addedIds.includes(e.id))
    .map((e) => formatListing(fromFeed(e), e));
  const suppressed = hidden.map(fromFeed);
  for (const item of extra as Listing[]) {
    if (item.date < from || item.date > through) continue;
    const live = guide.find((e) => matches(item, e));
    if (live) {
      // Keep the editorial selection if the source gets a live feed ID later.
      if (!live.pick && (item.pick || item.reserve)) {
        const { pick, reserve, why, art } = item;
        Object.assign(live, { pick, reserve, why, art });
      }
    } else if (!suppressed.some((e) => matches(item, e))) {
      guide.push(formatListing(item));
    }
  }
  // A cancellation or moderation decision should only affect that day.
  // Fill weekday vacancies exclusively from the editor's reviewed alternates.
  for (const date of new Set(guide.filter((e) => e.reserve).map((e) => e.date))) {
    const day = guide.filter((e) => e.date === date);
    const vacancies = Math.max(0, 5 - day.filter((e) => e.pick !== undefined).length);
    for (const alternate of day.filter((e) => e.reserve).slice(0, vacancies)) {
      alternate.pick = 51;
    }
  }
  for (const event of guide) {
    if (event.id && addedIds.includes(event.id)) event.pick ??= 0;
  }
  return guide.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.time ?? '24:00').localeCompare(b.time ?? '24:00') ||
      a.title.localeCompare(b.title)
  );
}
