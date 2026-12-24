import { unstable_cache } from 'next/cache';
import { redirect } from 'next/navigation';
import EventPageLayout from '@/components/EventPageLayout';
import type { Metadata } from 'next';
import { getEventMetadata, type DbEvent, type EventMetadata } from '@/lib/db/queries/events';
import type { FirstEvent } from '@/components/FirstEvents';
import { getFirstPage } from '@/lib/events/firstPage';
import { SITE_OPEN_GRAPH, SITE_URL } from '@/lib/seo/site';

const pageUrl = `${SITE_URL}/events`;
const title = 'Asheville events: everything coming up';
const description =
  'Everything coming up in and around Asheville, NC in one list: live music, comedy, markets, classes, family events and more. Filter by date, price, place or type of event.';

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

export const revalidate = 3600; // Fallback revalidation every hour

// Cached metadata - computed from ALL events for filter dropdowns
const getCachedMetadata = unstable_cache(
  async () => {
    console.log('[Events] Fetching filter metadata...');
    return getEventMetadata();
  },
  ['events-metadata'],
  { tags: ['events'], revalidate: 3600 }
);

interface EventsPageProps {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export default async function EventsPage({ searchParams }: EventsPageProps) {
  const params = await searchParams;

  // Backwards compatibility: redirect ?tab=forYou to /events/your-list (next.config.ts does
  // ?tab=top30)
  if (params.tab === 'forYou') {
    const newParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (key !== 'tab' && value) {
        newParams.set(key, Array.isArray(value) ? value[0] : value);
      }
    });
    const queryString = newParams.toString();
    redirect(`/events/your-list${queryString ? `?${queryString}` : ''}`);
  }

  let initialEvents: DbEvent[] = [];
  let initialNextCursor: string | null = null;
  let initialTotalCount = 0;
  let firstEvents: FirstEvent[] = [];
  let metadata: EventMetadata = {
    availableTags: [],
    availableLocations: [],
    availableZips: [],
  };

  try {
    // Fetch first page and metadata in parallel
    const [firstPageResult, metadataResult] = await Promise.all([
      getFirstPage(),
      getCachedMetadata(),
    ]);
    firstEvents = firstPageResult.firstDays;
    initialEvents = firstPageResult.events;
    initialNextCursor = firstPageResult.nextCursor;
    initialTotalCount = firstPageResult.totalCount;
    metadata = metadataResult;
    console.log(
      `[Events] SSR loaded ${initialEvents.length} events (of ${initialTotalCount} total)`
    );
  } catch (error) {
    console.error('[Events] Failed to fetch events:', error);
    // Fallback to empty arrays
  }

  return (
    <EventPageLayout
      activeTab="all"
      initialEvents={initialEvents}
      initialTotalCount={initialTotalCount}
      metadata={metadata}
      top30Events={{ overall: [], weird: [], social: [] }}
      initialNextCursor={initialNextCursor}
      firstEvents={firstEvents}
    />
  );
}
