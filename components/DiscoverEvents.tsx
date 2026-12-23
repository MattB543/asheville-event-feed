'use client';

import { useState } from 'react';
import Image from 'next/image';
import IntentLink from './IntentLink';
import type { DiscoverPick } from '@/lib/events/discoverPicks';
import { nextImageSrc } from '@/lib/utils/eventImages';

// The `data-ph-capture-attribute-discover` names tell these links apart in PostHog

/** A slim row at the top of the page, for visitors who never scroll as far as the card */
export function DiscoverBar({ className = 'px-4 sm:px-0 -mt-2 mb-2' }: { className?: string }) {
  const link =
    'py-2 text-sm font-medium text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300';
  return (
    <nav
      aria-label="More events"
      className={`flex justify-between sm:justify-start sm:gap-6 ${className}`}
    >
      <IntentLink href="/events" className={link} data-ph-capture-attribute-discover="bar_all">
        All Asheville events
      </IntentLink>
      <IntentLink
        href="/events/top30"
        className={link}
        data-ph-capture-attribute-discover="bar_top30"
      >
        Top 30 events
      </IntentLink>
    </nav>
  );
}

/** Points someone on a single event's or group's page to the lists */
export function DiscoverCard({
  title,
  picks = [],
  className = '',
}: {
  title: string;
  picks?: DiscoverPick[];
  className?: string;
}) {
  const button =
    'flex-1 sm:flex-none inline-flex items-center justify-center px-3 sm:px-5 py-2.5 rounded-lg border text-sm font-semibold text-center transition-colors';
  return (
    <section
      aria-labelledby="discover-title"
      className={`rounded-xl border border-brand-200 dark:border-brand-800 bg-white dark:bg-gray-900 p-4 sm:p-5 ${className}`}
    >
      <h2
        id="discover-title"
        className="text-base sm:text-lg font-bold text-gray-900 dark:text-gray-100"
      >
        {title}
      </h2>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
        AVL GO lists thousands of local events, and picks the top 30 for the next 30 days. No
        account needed.
      </p>
      <div className="mt-3 flex gap-2">
        <IntentLink
          href="/events/top30"
          className={`${button} border-brand-600 bg-brand-600 text-white hover:border-brand-700 hover:bg-brand-700`}
          data-ph-capture-attribute-discover="card_top30"
        >
          See the Top 30
        </IntentLink>
        <IntentLink
          href="/events"
          className={`${button} border-brand-600 dark:border-brand-400 text-brand-600 dark:text-brand-400 hover:bg-brand-50 dark:hover:bg-brand-950/50`}
          data-ph-capture-attribute-discover="card_all"
        >
          Browse all events
        </IntentLink>
      </div>
      <IntentLink
        href="/events/this-weekend"
        className="mt-1 inline-block py-2 text-sm font-medium text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300"
        data-ph-capture-attribute-discover="card_weekend"
      >
        Things to do this weekend
      </IntentLink>

      {picks.length > 0 && (
        <ul className="mt-4 divide-y lg:divide-y-0 divide-gray-200 dark:divide-gray-700 border-t border-gray-200 dark:border-gray-700 lg:grid lg:grid-cols-3 lg:gap-6">
          {picks.map((pick) => (
            <li key={pick.id} className="min-w-0 py-3 last:pb-0 lg:pt-4 lg:pb-0">
              <IntentLink
                href={pick.href}
                className="group flex items-center lg:items-start gap-3"
                data-ph-capture-attribute-discover="card_event"
              >
                <PickImage src={pick.imageUrl} />
                <span className="min-w-0">
                  <span className="block text-xs font-medium text-brand-700 dark:text-brand-300">
                    {pick.reason}
                  </span>
                  <span className="font-semibold text-gray-900 dark:text-gray-100 group-hover:text-brand-600 dark:group-hover:text-brand-400 line-clamp-2 break-words">
                    {pick.title}
                  </span>
                  <span className="block text-sm text-gray-600 dark:text-gray-400 truncate">
                    {[pick.date, pick.venue].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </IntentLink>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PickImage({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);
  const shown = (!failed && nextImageSrc(src)) || '/asheville-default.jpg';
  return (
    <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-md bg-gray-200 dark:bg-gray-800">
      <Image
        src={shown}
        alt=""
        fill
        sizes="112px"
        className="object-cover"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    </span>
  );
}
