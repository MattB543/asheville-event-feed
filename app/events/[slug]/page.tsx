import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { generateEventSlug } from '@/lib/utils/slugify';
import EventPageClient from './EventPageClient';
import {
  getEventBySlug,
  getNextDate,
  getSimilarEvents,
  serializeEvent,
} from '@/lib/events/getEvent';
import { pickDiscoverEvents } from '@/lib/events/discoverPicks';
import { eventPageNotice, eventPageState } from '@/lib/events/pageState';
import { getRankedTop30 } from '@/lib/events/top30';
import { createClient } from '@/lib/supabase/server';
import { isAdmin } from '@/lib/utils/admin';
import { editedList } from '@/lib/events/edits';
import { isUserVerifiedCurator } from '@/lib/supabase/curatorProfile';
import { buildEventJsonLd, buildEventMetaDescription, isLiveEvent } from '@/lib/seo/eventJsonLd';
import { SITE_URL } from '@/lib/seo/site';
import { visibleOverride, type ScoreOverride } from '@/lib/utils/scoreCalculation';

interface PageProps {
  params: Promise<{ slug: string }>;
}

// Titles are bare: the root layout's template appends " | AVL GO"
const notFoundMetadata: Metadata = {
  title: 'Event Not Found',
  description: "The event you're looking for could not be found.",
  robots: { index: false },
};

/**
 * Generate dynamic metadata for SEO
 */
export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const event = await getEventBySlug(slug);

  if (!event) {
    return notFoundMetadata;
  }

  const eventUrl = `${SITE_URL}/events/${generateEventSlug(event.title, event.startDate, event.id)}`;
  const description = buildEventMetaDescription(event);

  // Use event image or fall back to site OG image
  const ogImage = event.imageUrl?.startsWith('data:')
    ? `${SITE_URL}/avlgo-og.png` // Don't use base64 for OG images
    : event.imageUrl || `${SITE_URL}/avlgo-og.png`;

  return {
    title: event.title,
    description,
    keywords: event.tags || [],

    alternates: {
      canonical: eventUrl,
    },

    openGraph: {
      type: 'website',
      url: eventUrl,
      title: event.title,
      description,
      siteName: 'AVL GO',
      locale: 'en_US',
      images: [
        {
          url: ogImage,
          width: 1200,
          height: 630,
          alt: event.title,
        },
      ],
    },

    twitter: {
      card: 'summary_large_image',
      title: event.title,
      description,
      images: [ogImage],
      creator: '@mattbrooksxyz',
    },

    // Deduped/dead rows still render so shared links work, but stay out of search.
    // Live rows inherit the root robots settings.
    ...(isLiveEvent(event) ? {} : { robots: { index: false, follow: true } }),
  };
}

/**
 * Event Page Component
 */
export default async function EventPage({ params }: PageProps) {
  // Rendered per request: whether the event is over depends on today's date
  await connection();
  const { slug } = await params;

  // Check user permissions for score viewing/editing
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const viewerIsAdmin = isAdmin(user?.id);

  const event = await getEventBySlug(slug, { includeHidden: viewerIsAdmin });

  if (!event) {
    notFound();
  }

  // Verify the slug matches (prevents accessing same event via wrong slug)
  const expectedSlug = generateEventSlug(event.title, event.startDate, event.id);
  if (slug !== expectedSlug) {
    // Redirect to canonical URL would be ideal, but for now just show the event
    // In production, you might want: redirect(`/events/${expectedSlug}`)
  }

  const eventUrl = `${SITE_URL}/events/${expectedSlug}`;

  const viewerIsVerifiedCurator = user?.id ? await isUserVerifiedCurator(user.id) : false;

  // Determine score permissions
  const canViewScores = viewerIsAdmin || viewerIsVerifiedCurator;
  const canEditScores = viewerIsAdmin;

  const pageState = eventPageState(event);

  // An event that isn't coming up gets suggestions, which the page can do without
  const [similar, top30, next] = await Promise.all([
    // More for the suggestions: a weekly event's own dates can fill the first 50
    getSimilarEvents(event.id, pageState === 'upcoming' ? 50 : 100),
    pageState === 'upcoming'
      ? []
      : getRankedTop30().catch((error: unknown) => {
          console.error('[EventPage] Could not load the Top 30:', error);
          return [];
        }),
    pageState === 'upcoming'
      ? null
      : getNextDate(event).catch((error: unknown) => {
          console.error('[EventPage] Could not look up the next date:', error);
          return null;
        }),
  ]);
  const discoverPicks =
    pageState === 'upcoming' ? [] : pickDiscoverEvents({ eventId: event.id, similar, top30, next });

  // JSON-LD structured data for SEO (null for deduped/dead rows)
  const jsonLd = buildEventJsonLd(event, eventUrl, SITE_URL);

  return (
    <>
      {/* JSON-LD Structured Data */}
      {jsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c'),
          }}
        />
      )}

      {/* Client Component with interactive features */}
      <EventPageClient
        event={serializeEvent(event)}
        eventPageUrl={eventUrl}
        pageState={pageState}
        inFeed={isLiveEvent(event)}
        notice={eventPageNotice(event, pageState)}
        discoverPicks={discoverPicks}
        similarEvents={similar.slice(0, 50)}
        canViewScores={canViewScores}
        canEditScores={canEditScores}
        scoreOverride={visibleOverride(
          event.scoreOverride as ScoreOverride | null,
          viewerIsAdmin ? 'admin' : viewerIsVerifiedCurator ? 'curator' : 'visitor'
        )}
        admin={
          viewerIsAdmin
            ? {
                hidden: event.hidden === true,
                edited: editedList(event.editedFields),
              }
            : undefined
        }
      />
    </>
  );
}
