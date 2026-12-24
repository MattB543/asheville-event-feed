'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { TAG_CATEGORIES } from '@/lib/config/tagCategories';
import {
  cleanFilters,
  MAX_ALERTS,
  MAX_LIST,
  searchRequest,
  type AlertFilters,
  type AlertRequest,
} from '@/lib/emails/filters';
import { useEmailOffer } from './EmailOffer';
import EmailSignup from './EmailSignup';

const TAGS = TAG_CATEGORIES.flatMap((category): readonly string[] => category.tags);

const card =
  'rounded-xl border border-gray-200 bg-white p-4 sm:p-5 dark:border-gray-800 dark:bg-gray-900';
const heading = 'font-semibold text-gray-900 dark:text-gray-100';
const hint = 'mt-1 text-sm text-gray-600 dark:text-gray-400';
const field =
  'mt-3 h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-900 outline-none placeholder:text-gray-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:placeholder:text-gray-500';

function Choice({
  checked,
  onChange,
  title,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  children: string;
}) {
  return (
    <label className={`flex cursor-pointer gap-3 ${card}`}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600"
      />
      <span>
        <span className={`block ${heading}`}>{title}</span>
        <span className={`block ${hint}`}>{children}</span>
      </span>
    </label>
  );
}

/** Set up any of the emails from scratch, on /emails. */
export default function EmailPicker({ venues }: { venues: string[] }) {
  const offer = useEmailOffer();
  const [thursday, setThursday] = useState(false);
  const [top30, setTop30] = useState(false);
  const [tags, setTags] = useState<string[]>([]);
  const [words, setWords] = useState('');
  const [places, setPlaces] = useState<string[]>([]);

  const { requests, rejected } = useMemo(() => {
    const typed = [...new Set(words.split(',').map((word) => word.trim()))].filter(Boolean);
    const searches = [
      // One alert for the tags together, one for each word and each venue
      ...(tags.length > 0 ? [cleanFilters({ tagsInclude: tags })] : []),
      ...typed.map((search) => cleanFilters({ search })),
      ...places.map((venue) => cleanFilters({ venue })),
    ];
    const alerts: AlertRequest[] = [
      ...(thursday
        ? [{ kind: 'thursday' as const, filters: {}, frequency: 'weekly' as const }]
        : []),
      ...(top30 ? [{ kind: 'top30' as const, filters: {}, frequency: 'weekly' as const }] : []),
      ...searches.filter((filters): filters is AlertFilters => filters !== null).map(searchRequest),
    ];
    return {
      requests: alerts,
      rejected: typed.filter((search) => !cleanFilters({ search })),
    };
  }, [thursday, top30, tags, words, places]);
  const tooMany =
    tags.length > MAX_LIST
      ? `That’s more than ${MAX_LIST} kinds of events. Take a few off to go on.`
      : requests.length > MAX_ALERTS
        ? `That’s more than ${MAX_ALERTS} alerts, the most one address can have. Take a few off to go on.`
        : null;

  return (
    // ph-no-capture: what someone picks or types here stays out of what PostHog records
    <div className="ph-no-capture space-y-4">
      {offer.thursday && (
        <Choice checked={thursday} onChange={setThursday} title="The Thursday email">
          6 things to do on Fri, Sat, and Sun.
        </Choice>
      )}
      <Choice checked={top30} onChange={setTop30} title="New in the Top 30">
        The best events of the next 30 days. You get the full list once, then only what’s new on it
        each Thursday.
      </Choice>

      <section className={card} aria-labelledby="emails-tags">
        <h2 id="emails-tags" className={heading}>
          Kinds of events
        </h2>
        <p className={hint}>New ones of any kind you pick.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {TAGS.map((tag) => {
            const picked = tags.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                aria-pressed={picked}
                onClick={() =>
                  setTags(picked ? tags.filter((name) => name !== tag) : [...tags, tag])
                }
                className={`min-h-10 cursor-pointer rounded-full border px-3.5 text-sm font-medium transition-colors ${
                  picked
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700'
                }`}
              >
                {tag}
              </button>
            );
          })}
        </div>
      </section>

      <section className={card}>
        <label htmlFor="emails-words" className={`block ${heading}`}>
          Words
        </label>
        <p id="emails-words-hint" className={hint}>
          A band, a hobby, anything. Put commas between them.
        </p>
        <input
          id="emails-words"
          type="text"
          value={words}
          onChange={(event) => setWords(event.target.value)}
          aria-describedby="emails-words-hint"
          placeholder="contra dance, pottery"
          autoComplete="off"
          className={field}
        />
        {rejected.length > 0 && (
          <p role="alert" className="mt-2 text-sm break-words text-red-700 dark:text-red-300">
            We can’t use “{rejected[0].slice(0, 40)}”. Try a few plain words.
          </p>
        )}
      </section>

      {venues.length > 0 && (
        <section className={card}>
          <label htmlFor="emails-venue" className={`block ${heading}`}>
            Venues
          </label>
          <p id="emails-venue-hint" className={hint}>
            Anything new they add.
          </p>
          <select
            id="emails-venue"
            value=""
            aria-describedby="emails-venue-hint"
            onChange={(event) => {
              const venue = event.target.value;
              if (venue) setPlaces((current) => [...new Set([...current, venue])]);
            }}
            className={field}
          >
            <option value="">Choose a venue</option>
            {venues.map((venue) => (
              <option key={venue} value={venue} disabled={places.includes(venue)}>
                {venue}
              </option>
            ))}
          </select>
          {places.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2">
              {places.map((venue) => (
                <li
                  key={venue}
                  className="inline-flex max-w-full items-center rounded-full bg-brand-100 pl-3.5 text-sm font-medium text-brand-900 dark:bg-brand-900/60 dark:text-brand-100"
                >
                  <span className="truncate">{venue}</span>
                  <button
                    type="button"
                    onClick={() => setPlaces(places.filter((name) => name !== venue))}
                    aria-label={`Remove ${venue}`}
                    className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center"
                  >
                    <X aria-hidden="true" className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className={card} aria-labelledby="emails-signup">
        <h2 id="emails-signup" className={`mb-3 ${heading}`}>
          Your emails
        </h2>
        {tooMany ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {tooMany}
          </p>
        ) : requests.length > 0 ? (
          <EmailSignup requests={requests} place="emails" />
        ) : (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Pick something above and it shows up here.
          </p>
        )}
      </section>

      <p className="text-sm text-gray-600 dark:text-gray-400">
        Want something more exact, like free trivia on Tuesdays? Set the filters on the{' '}
        <Link href="/events" className="font-medium text-brand-700 underline dark:text-brand-300">
          events feed
        </Link>
        , then tap “Email me new events like these”.
      </p>
    </div>
  );
}
