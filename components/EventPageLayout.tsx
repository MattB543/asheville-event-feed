import Link from 'next/link';
import EventFeed from '@/components/EventFeed';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import InfoBanner from '@/components/InfoBanner';
import Header from '@/components/Header';
import FooterCredit from '@/components/FooterCredit';
import IntentLink from '@/components/IntentLink';
import type { FirstEvent } from '@/components/FirstEvents';
import {
  type DbEvent,
  type EventMetadata,
  type Top30EventsByCategory,
} from '@/lib/db/queries/events';

interface EventPageLayoutProps {
  // Not Header's union: this layout always renders EventFeed, which has a
  // Your List mode but no groups or poster mode.
  activeTab: 'all' | 'top30' | 'yourList';
  initialEvents: DbEvent[];
  initialTotalCount: number;
  metadata: EventMetadata;
  top30Events: Top30EventsByCategory;
  /** These two: /events only */
  initialNextCursor?: string | null;
  firstEvents?: FirstEvent[];
}

export default function EventPageLayout({
  activeTab,
  initialEvents,
  initialTotalCount,
  metadata,
  top30Events,
  initialNextCursor,
  firstEvents,
}: EventPageLayoutProps) {
  return (
    <main className="min-h-screen flex flex-col bg-gray-50 dark:bg-gray-950">
      {/* Your List has no tab any more (it lives in the account menu) */}
      <Header activeTab={activeTab} />

      <InfoBanner />

      <div className="flex-grow">
        {/* Top 30 has its heading in the feed, above its own buttons */}
        {activeTab === 'all' && (
          <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-6 flex items-baseline justify-between gap-4">
            <h1 className="text-lg sm:text-2xl font-bold text-gray-900 dark:text-gray-100">
              Asheville events
            </h1>
            <IntentLink
              href="/events/this-weekend"
              className="text-sm font-medium text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300"
            >
              This weekend
            </IntentLink>
          </div>
        )}
        <ErrorBoundary>
          <EventFeed
            initialEvents={initialEvents}
            initialTotalCount={initialTotalCount}
            initialMetadata={metadata}
            activeTab={activeTab}
            top30Events={top30Events}
            initialNextCursor={initialNextCursor}
            firstEvents={firstEvents}
          />
        </ErrorBoundary>
      </div>

      <footer className="bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 mt-8 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
        <FooterCredit />
        <p className="mb-2">
          <Link
            href="/developers"
            className="underline hover:text-gray-700 dark:hover:text-gray-300"
          >
            Free events API
          </Link>
        </p>
        <p>
          © {new Date().getFullYear()} AVL GO. Not affiliated with AVL Today, Eventbrite, Facebook
          Events, or Meetup.
        </p>
      </footer>
    </main>
  );
}
