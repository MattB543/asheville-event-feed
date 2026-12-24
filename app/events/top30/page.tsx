import { unstable_cache } from 'next/cache';
import { connection } from 'next/server';
import EventPageLayout from '@/components/EventPageLayout';
import type { Metadata } from 'next';
import {
  getListedEventCount,
  getEventMetadata,
  queryTop30Events,
  type EventMetadata,
  type Top30EventsByCategory,
} from '@/lib/db/queries/events';
import { SITE_OPEN_GRAPH, SITE_URL } from '@/lib/seo/site';
import { getTodayStringEastern } from '@/lib/utils/timezone';

const pageUrl = `${SITE_URL}/events/top30`;
const title = 'Top 30 things to do in Asheville this month';
const description =
  'The 30 best events in and around Asheville, NC in the next 30 days, in order: concerts, festivals, shows and one-of-a-kind local happenings. Updated every day.';

export const metadata: Metadata = {
  title,
  description,
  // Without a query string: a filtered link is this same page
  alternates: { canonical: pageUrl },
  openGraph: { ...SITE_OPEN_GRAPH, url: pageUrl, title, description },
  twitter: {
    card: 'summary_large_image',
    title,
    description,
    images: ['/avlgo-og.png'],
    creator: '@mattbrooksxyz',
  },
};

const TOP30_CANDIDATE_LIMIT = 50;

// Cached metadata - computed from ALL events for filter dropdowns
const getCachedMetadata = unstable_cache(
  async () => {
    console.log('[Top30] Fetching filter metadata...');
    return getEventMetadata();
  },
  ['events-metadata'],
  { tags: ['events'], revalidate: 3600 }
);

// Cached top 30 events query, kept per Eastern day, or yesterday's would show after midnight
const getTop30Events = () =>
  unstable_cache(
    async () => {
      console.log(`[Top30] Fetching top 30 candidates (limit=${TOP30_CANDIDATE_LIMIT})...`);
      return queryTop30Events(TOP30_CANDIDATE_LIMIT);
    },
    ['events-top30', getTodayStringEastern()],
    { tags: ['events'], revalidate: 3600 }
  )();

export default async function Top30Page() {
  // Rendered per request, or the page itself would be kept past midnight
  await connection();

  let initialTotalCount = 0;
  let top30Events: Top30EventsByCategory = { overall: [], weird: [], social: [] };
  let metadata: EventMetadata = {
    availableTags: [],
    availableLocations: [],
    availableZips: [],
  };

  try {
    // Fetch the event count, metadata, and top 30 in parallel
    const [eventCount, metadataResult, top30Result] = await Promise.all([
      // Only the count (for the AI chat's greeting), not the feed's first page: the tab renders
      // its own candidates, and the 250 events made this a 1.2 MB page rebuilt on every
      // events invalidation
      getListedEventCount(),
      getCachedMetadata(),
      getTop30Events(),
    ]);
    initialTotalCount = eventCount;
    metadata = metadataResult;
    top30Events = top30Result;
    console.log(
      `[Top30] SSR loaded top30: ${top30Events.overall.length} overall, ${top30Events.weird.length} weird, ${top30Events.social.length} social (${initialTotalCount} events total)`
    );
  } catch (error) {
    console.error('[Top30] Failed to fetch events:', error);
    // Fallback to empty arrays
  }

  return (
    <EventPageLayout
      activeTab="top30"
      initialEvents={[]}
      initialTotalCount={initialTotalCount}
      metadata={metadata}
      top30Events={top30Events}
    />
  );
}
