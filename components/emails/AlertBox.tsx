'use client';

import { useMemo, useState } from 'react';
import { Bell, X } from 'lucide-react';
import {
  describeFilters,
  filtersFromFeed,
  searchRequest,
  type AlertFilters,
  type SignupPlace,
} from '@/lib/emails/filters';
import { followFilters } from '@/lib/emails/place';
import type { DateFilterType } from '@/lib/types/filters';
import type { EventMatchFilters } from '@/lib/utils/eventFilterMatch';
import { useEmailOffer } from './EmailOffer';
import EmailSignup from './EmailSignup';

/** One line that offers an alert, and opens into the sign-up box when tapped. */
function AlertBox({
  title,
  filters,
  place,
  note,
  className = '',
}: {
  title: string;
  filters: AlertFilters;
  place: SignupPlace;
  /** Where the alert differs from what's on screen */
  note?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const requests = useMemo(() => [searchRequest(filters)], [filters]);

  if (!open) {
    return (
      <div className={className}>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex min-h-11 max-w-full cursor-pointer items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2 text-left text-sm font-medium text-brand-800 transition-colors hover:bg-brand-100 dark:border-brand-800 dark:bg-brand-950/40 dark:text-brand-200 dark:hover:bg-brand-950"
        >
          <Bell aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span className="min-w-0 break-words">{title}</span>
        </button>
      </div>
    );
  }
  return (
    <section
      aria-label={title}
      className={`relative rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900 ${className}`}
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-600 dark:text-gray-400">
          <Bell aria-hidden="true" className="h-4 w-4 shrink-0" />
          {title}
        </h2>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Close"
          className="-m-2 cursor-pointer rounded-lg p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800 dark:hover:text-gray-300"
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>
      {note && <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">{note}</p>}
      <EmailSignup requests={requests} place={place} autoFocus />
    </section>
  );
}

/** The feed's dates an alert can't keep: by the time there is something new, they're over. */
const DATE_NOTES: Partial<Record<DateFilterType, string>> = {
  today: 'Covers any date, not just today.',
  tomorrow: 'Covers any date, not just tomorrow.',
  weekend: 'Covers every weekend, not just this one.',
};

/** On the feed while a search or filter is on: what's on screen, saved as an alert. */
export function FeedAlertBox({ filters }: { filters: EventMatchFilters }) {
  const offer = useEmailOffer();
  const alert = useMemo(() => filtersFromFeed(filters), [filters]);
  if (!offer.alerts || !alert) return null;
  return (
    <AlertBox
      title="Email me new events like these"
      filters={alert}
      place="feed"
      note={DATE_NOTES[filters.dateFilter]}
      className="mx-3 mb-4 max-w-xl sm:mx-0"
    />
  );
}

/** On an event's page: its venue, or else its organizer, or else the kind of event it is. */
export function EventAlertBox({
  event,
}: {
  event: {
    title: string;
    organizer: string | null;
    location: string | null;
    tags: string[] | null;
  };
}) {
  const offer = useEmailOffer();
  const { title, organizer, location, tags } = event;
  const filters = useMemo(
    () => followFilters({ title, organizer, location, tags }),
    [title, organizer, location, tags]
  );
  if (!offer.alerts || !filters) return null;
  const name = filters.venue ?? filters.organizer;
  return (
    <AlertBox
      title={
        name
          ? `Email me when ${name} adds something`
          : `Email me new events: ${describeFilters(filters)}`
      }
      filters={filters}
      place="event"
      className="mt-6 max-w-xl"
    />
  );
}
