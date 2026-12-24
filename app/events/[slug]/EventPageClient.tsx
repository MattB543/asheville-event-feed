'use client';

import { useState, useCallback, useEffect, useMemo } from 'react';
import dynamic from 'next/dynamic';
import posthog from 'posthog-js';
import { ArrowLeft } from 'lucide-react';
import IntentLink from '@/components/IntentLink';
import Header from '@/components/Header';
import FooterCredit from '@/components/FooterCredit';
import EventContent from '@/components/EventContent';
import { DiscoverBar, DiscoverCard } from '@/components/DiscoverEvents';
import { EventAlertBox } from '@/components/emails/AlertBox';
import SimilarEventsSection from '@/components/SimilarEventsSection';
import AdminScorePanel from '@/components/AdminScorePanel';
import AdminEventPanel from '@/components/AdminEventPanel';
import { useFavorites } from '@/lib/hooks/useFavorites';
import { useFavoritesSync } from '@/lib/hooks/usePreferenceSync';
import type { ScoreOverride } from '@/lib/utils/scoreCalculation';
import type { LockedField } from '@/lib/events/edits';
import type { DiscoverPick } from '@/lib/events/discoverPicks';
import type { EventPageState } from '@/lib/events/pageState';

// Lazy load modal to reduce initial JS bundle
const EventDetailModal = dynamic(() => import('@/components/EventDetailModal'), { ssr: false });
const Top30CalendarModal = dynamic(() => import('@/components/Top30CalendarModal'), {
  ssr: false,
});

interface SimilarEvent {
  id: string;
  sourceId: string;
  source: string;
  title: string;
  description: string | null;
  aiSummary: string | null;
  startDate: string;
  location: string | null;
  organizer: string | null;
  price: string | null;
  url: string;
  imageUrl: string | null;
  tags: string[] | null;
  timeUnknown: boolean;
  recurringType: string | null;
  favoriteCount: number;
  similarity: number;
}

interface EventPageClientProps {
  event: {
    id: string;
    sourceId: string;
    title: string;
    description: string | null;
    aiSummary: string | null;
    startDate: string;
    location: string | null;
    organizer: string | null;
    price: string | null;
    imageUrl: string | null;
    url: string;
    tags: string[] | null;
    source: string;
    timeUnknown: boolean;
    favoriteCount: number;
    // Score fields
    score: number | null;
    scoreRarity: number | null;
    scoreUnique: number | null;
    scoreMagnitude: number | null;
    scoreReason: string | null;
  };
  eventPageUrl: string;
  pageState: EventPageState;
  /** False for a row the lists leave out, such as a duplicate: Your feed couldn't show it if saved */
  inFeed: boolean;
  /** Why the event isn't coming up; null when it is */
  notice?: string | null;
  discoverPicks?: DiscoverPick[];
  similarEvents?: SimilarEvent[];
  canViewScores?: boolean;
  canEditScores?: boolean;
  /** As much of it as the viewer may see (visibleOverride) */
  scoreOverride?: ScoreOverride | null;
  /** Set only for admins */
  admin?: { hidden: boolean; edited: LockedField[] };
}

export default function EventPageClient({
  event,
  eventPageUrl,
  pageState,
  inFeed,
  notice = null,
  discoverPicks = [],
  similarEvents = [],
  canViewScores = false,
  canEditScores = false,
  scoreOverride: initialScoreOverride = null,
  admin,
}: EventPageClientProps) {
  useFavoritesSync();

  // A page view alone can't tell this page from the event preview, nor an event that's over
  useEffect(() => {
    if (!posthog.__loaded) return;
    posthog.capture('event_page_shown', { event_id: event.id, state: pageState });
  }, [event.id, pageState]);

  const { favoriteIds, toggleFavorite } = useFavorites();
  const isFavorited = favoriteIds.includes(event.id);
  const [favoriteCount, setFavoriteCount] = useState(event.favoriteCount);
  const [justSaved, setJustSaved] = useState(false);
  const [top30CalendarOpen, setTop30CalendarOpen] = useState(false);
  const isUpcoming = pageState === 'upcoming';
  const [scoreOverride, setScoreOverride] = useState(initialScoreOverride);
  const scorePanelProps = {
    eventId: event.id,
    aiScores: {
      rarity: event.scoreRarity,
      unique: event.scoreUnique,
      magnitude: event.scoreMagnitude,
    },
    scoreReason: event.scoreReason,
    scoreOverride,
    onScoreUpdate: setScoreOverride,
  };

  // Similar event modal state
  type ModalEvent = {
    id: string;
    sourceId: string;
    source: string;
    title: string;
    description?: string | null;
    aiSummary?: string | null;
    startDate: Date;
    location: string | null;
    organizer: string | null;
    price: string | null;
    imageUrl: string | null;
    url: string;
    tags?: string[] | null;
    timeUnknown?: boolean;
  };
  const [similarEventModalOpen, setSimilarEventModalOpen] = useState(false);
  const [selectedSimilarEvent, setSelectedSimilarEvent] = useState<ModalEvent | null>(null);

  // Similar events favorites come from the same shared store as the main heart
  const similarFavorites = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const [similarFavoriteCounts, setSimilarFavoriteCounts] = useState<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    similarEvents.forEach((e) => {
      counts[e.id] = e.favoriteCount;
    });
    return counts;
  });

  // The shared store owns the favorite id list, localStorage and rollback;
  // only the displayed counts are local to this page.
  const handleToggleFavorite = async (eventId: string) => {
    try {
      const { isFavorited: saved, favoriteCount: serverCount } = await toggleFavorite(eventId);
      setJustSaved(saved);
      if (serverCount !== null) {
        setFavoriteCount(serverCount);
      }
    } catch {
      setJustSaved(false);
      // The shared store rolls the heart/localStorage back. The count is only
      // changed from an authoritative successful response, so it needs no undo.
    }
  };

  // Handler for toggling favorites on similar events
  const handleToggleSimilarFavorite = async (eventId: string) => {
    try {
      const { favoriteCount: serverCount } = await toggleFavorite(eventId);
      if (serverCount !== null) {
        setSimilarFavoriteCounts((prev) => ({ ...prev, [eventId]: serverCount }));
      }
    } catch {
      // Heart/localStorage rollback is owned by the shared store; counts only
      // change from successful server responses.
    }
  };

  // Handler to open similar event in modal
  const handleOpenSimilarEventModal = useCallback((eventData: ModalEvent) => {
    setSelectedSimilarEvent(eventData);
    setSimilarEventModalOpen(true);
  }, []);

  const handleCloseSimilarEventModal = useCallback(() => {
    setSimilarEventModalOpen(false);
    setSelectedSimilarEvent(null);
  }, []);

  const startDate = new Date(event.startDate);

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-950 flex flex-col">
      <Header />

      {/* Main Content */}
      <article className="w-full max-w-7xl mx-auto px-0 sm:px-6 lg:px-8 py-4 sm:py-8">
        {isUpcoming ? (
          <DiscoverBar />
        ) : (
          <div className="px-4 sm:px-0">
            <h1 className="text-2xl lg:text-3xl font-bold text-gray-900 dark:text-gray-100 break-words">
              {event.title}
            </h1>
            {notice && (
              <p className="mt-3 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
                {notice}
              </p>
            )}
            <DiscoverCard
              title="What’s coming up around Asheville"
              picks={discoverPicks}
              className="mt-4"
            />
            <h2 className="mt-8 mb-4 text-lg font-bold text-gray-900 dark:text-gray-100">
              Original event details
            </h2>
          </div>
        )}

        <EventContent
          event={{
            ...event,
            startDate,
          }}
          eventPageUrl={eventPageUrl}
          isFavorited={isFavorited}
          favoriteCount={favoriteCount}
          onToggleFavorite={(id) => void handleToggleFavorite(id)}
          showTitle={isUpcoming}
          showCalendar={isUpcoming}
          showFavorite={inFeed}
          onTop30Calendar={() => setTop30CalendarOpen(true)}
          afterActions={
            <p role="status" className="text-sm text-gray-600 dark:text-gray-400">
              {justSaved && isFavorited && isUpcoming && (
                <span className="mt-3 block">
                  Saved ·{' '}
                  <IntentLink
                    href="/events/your-list"
                    className="font-medium text-brand-600 dark:text-brand-400 hover:underline"
                    data-ph-capture-attribute-discover="saved_feed"
                  >
                    View your feed
                  </IntentLink>
                </span>
              )}
            </p>
          }
          afterDescription={
            isUpcoming && (
              <>
                <EventAlertBox event={event} />
                <DiscoverCard title="More events around Asheville" className="mt-6" />
              </>
            )
          }
          className="mb-8"
        />

        {/* Admins get the scores inside their panel; verified curators see them on their own */}
        {admin ? (
          <div className="px-4 sm:px-0">
            <AdminEventPanel
              eventId={event.id}
              values={{ title: event.title, location: event.location, price: event.price }}
              hidden={admin.hidden}
              edited={admin.edited}
            >
              {event.score !== null && (
                <AdminScorePanel {...scorePanelProps} canEdit={canEditScores} embedded />
              )}
            </AdminEventPanel>
          </div>
        ) : (
          canViewScores &&
          event.score !== null && (
            <div className="px-4 sm:px-0">
              <AdminScorePanel {...scorePanelProps} canEdit={canEditScores} />
            </div>
          )
        )}

        {/* Similar Events */}
        {similarEvents.length > 0 && (
          <SimilarEventsSection
            similarEvents={similarEvents}
            isLoading={false}
            onToggleFavorite={(id) => void handleToggleSimilarFavorite(id)}
            favoriteIds={similarFavorites}
            favoriteCounts={similarFavoriteCounts}
            onOpenEventModal={handleOpenSimilarEventModal}
            showBackLink={true}
          />
        )}

        {/* Back Link */}
        <div className="pt-8 border-t border-gray-200 dark:border-gray-700 px-4 sm:px-0">
          <IntentLink
            href="/events"
            className="inline-flex items-center gap-2 text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 font-medium"
          >
            <ArrowLeft size={18} />
            Browse all Asheville events
          </IntentLink>
        </div>
      </article>

      {/* Footer */}
      <footer className="bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 mt-8 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
        <FooterCredit />
        <p>
          &copy; {new Date().getFullYear()} AVL GO. Not affiliated with AVL Today, Eventbrite,
          Facebook Events, or Meetup.
        </p>
      </footer>

      {top30CalendarOpen && (
        <Top30CalendarModal isOpen onClose={() => setTop30CalendarOpen(false)} />
      )}

      {/* Similar Event Modal */}
      {selectedSimilarEvent && (
        <EventDetailModal
          isOpen={similarEventModalOpen}
          onClose={handleCloseSimilarEventModal}
          event={selectedSimilarEvent}
          isFavorited={similarFavorites.has(selectedSimilarEvent.id)}
          favoriteCount={similarFavoriteCounts[selectedSimilarEvent.id] || 0}
          onToggleFavorite={(id) => void handleToggleSimilarFavorite(id)}
        />
      )}
    </main>
  );
}
