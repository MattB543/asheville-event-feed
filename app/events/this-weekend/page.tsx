import type { Metadata } from 'next';
import { connection } from 'next/server';
import Header from '@/components/Header';
import FooterCredit from '@/components/FooterCredit';
import IntentLink from '@/components/IntentLink';
import WholeImage from '@/components/WholeImage';
import {
  getWeekendRows,
  planWeekend,
  weekendRange,
  type WeekendDay,
  type WeekendEvent,
} from '@/lib/events/weekend';
import { longDay } from '@/lib/holidays/format';
import { SITE_OPEN_GRAPH, SITE_URL } from '@/lib/seo/site';
import { DEFAULT_EVENT_IMAGE } from '@/lib/utils/eventImages';
import { cleanAshevilleFromSummary, cleanMarkdown } from '@/lib/utils/parsers';
import { formatDateEastern, parseAsEastern } from '@/lib/utils/timezone';

const pageUrl = `${SITE_URL}/events/this-weekend`;

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  const title = `Things to do in Asheville this weekend (${weekendRange()})`;
  const description = `Every event we know of in the Asheville area this weekend, ${weekendRange()}: the best of Friday, Saturday and Sunday first, then live music, markets, classes, family events and everything else, by time.`;
  return {
    title,
    description,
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
}

const linkClasses =
  'text-sm font-medium text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300';
const listClasses =
  'mt-4 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-2 sm:p-3 lg:columns-2 lg:gap-6';

export default async function ThisWeekendPage() {
  // Per request, like /groups: the events are cached per Eastern date, so the page itself must not
  // outlive that cache, or it would show last weekend on Monday
  await connection();

  let days: WeekendDay[] = [];
  let failed = false;
  try {
    days = planWeekend(await getWeekendRows());
  } catch (error) {
    console.error('[ThisWeekend] Failed to fetch events:', error);
    failed = true;
  }

  return (
    <main className="min-h-screen flex flex-col bg-gray-50 dark:bg-gray-950">
      <Header activeTab="weekend" />

      <div className="flex-grow">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-6 pb-10">
          <h1 className="text-lg sm:text-2xl font-bold text-gray-900 dark:text-gray-100">
            Things to do in Asheville this weekend{' '}
            <span className="whitespace-nowrap">({weekendRange()})</span>
          </h1>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
            {failed
              ? 'This weekend’s events are unavailable right now. Please try again shortly.'
              : 'The best of each day first, then everything else by time.'}
          </p>
          <nav aria-label="This weekend" className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
            {days.length > 1 &&
              days.map(({ date }) => (
                <a key={date} href={`#${dayName(date).toLowerCase()}`} className={linkClasses}>
                  {dayName(date)}
                </a>
              ))}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- between two /events
                pages, the feed reads its filters before the address changes and misses this one */}
            <a href="/events?dateFilter=weekend" className={linkClasses}>
              Search and filter this weekend
            </a>
          </nav>

          {days.map((day) => (
            <DaySection key={day.date} day={day} />
          ))}
        </div>
      </div>

      <footer className="bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 mt-8 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
        <FooterCredit />
        <p>© {new Date().getFullYear()} AVL GO. Check with the organizer before making plans.</p>
      </footer>
    </main>
  );
}

const noon = (date: string) => parseAsEastern(date, '12:00:00');
const dayName = (date: string) => formatDateEastern(noon(date), { weekday: 'long' });

function DaySection({ day: { date, best, rest, earlier } }: { day: WeekendDay }) {
  const id = dayName(date).toLowerCase();
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="mt-8 scroll-mt-4">
      <h2
        id={`${id}-heading`}
        className="text-lg sm:text-xl font-bold text-gray-900 dark:text-gray-100"
      >
        {longDay(noon(date))}
      </h2>
      {best.length === 0 && (
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
          Nothing {earlier.length > 0 ? 'more ' : ''}listed for this day.
        </p>
      )}
      <ul className="mt-3 grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
        {best.map((event) => (
          <EventCard key={event.showings[0].href} event={event} />
        ))}
      </ul>
      {rest.length > 0 && (
        <>
          <h3 className="mt-6 text-base font-bold text-gray-900 dark:text-gray-100">
            Everything else on {dayName(date)}
          </h3>
          <ul className={listClasses}>
            {rest.map((event) => (
              <EventLine key={event.showings[0].href} event={event} />
            ))}
          </ul>
        </>
      )}
      {earlier.length > 0 && (
        <details className="mt-4">
          <summary className={`cursor-pointer ${linkClasses}`}>
            Earlier today ({earlier.length})
          </summary>
          <ul className={listClasses}>
            {earlier.map((event) => (
              <EventLine key={event.showings[0].href} event={event} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function EventCard({ event }: { event: WeekendEvent }) {
  const [first, ...later] = event.showings;
  return (
    <li className="group relative flex sm:flex-col overflow-hidden rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
      <div className="relative w-28 shrink-0 sm:h-40 sm:w-full">
        <WholeImage
          src={event.imageUrl ?? DEFAULT_EVENT_IMAGE}
          alt=""
          sizes="(min-width: 1024px) 400px, (min-width: 640px) 50vw, 112px"
          referrerPolicy="no-referrer"
        />
      </div>
      <div className="min-w-0 flex-1 p-3 sm:p-4">
        <h4 className="font-bold leading-tight break-words text-gray-900 dark:text-gray-100 group-hover:text-brand-600 dark:group-hover:text-brand-400">
          {/* The link covers the whole card */}
          <IntentLink href={first.href} className="after:absolute after:inset-0">
            {event.title}
          </IntentLink>
        </h4>
        <p className="mt-1 text-sm text-gray-600 dark:text-gray-400 truncate">
          {[first.time, event.venue, event.price].filter(Boolean).join(' · ')}
        </p>
        <LaterShowings showings={later} />
        {event.summary && (
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-300 line-clamp-2 sm:line-clamp-3">
            {cleanAshevilleFromSummary(cleanMarkdown(event.summary))}
          </p>
        )}
      </div>
    </li>
  );
}

function EventLine({ event }: { event: WeekendEvent }) {
  const [first, ...later] = event.showings;
  return (
    <li className="flex gap-3 px-1 py-2 text-sm break-inside-avoid">
      <span className="w-16 shrink-0 text-gray-500 dark:text-gray-400">
        {first.time ?? 'No time'}
      </span>
      <div className="min-w-0 break-words">
        <IntentLink
          href={first.href}
          className="font-medium text-gray-900 dark:text-gray-100 hover:text-brand-600 dark:hover:text-brand-400"
        >
          {event.title}
        </IntentLink>
        {event.venue && <span className="text-gray-500 dark:text-gray-400"> · {event.venue}</span>}
        <LaterShowings showings={later} />
      </div>
    </li>
  );
}

/** The other times the same event starts that day, each with a page of its own */
function LaterShowings({ showings }: { showings: WeekendEvent['showings'] }) {
  if (showings.length === 0) return null;
  return (
    <p className="relative z-10 flex flex-wrap items-center gap-x-4 text-sm text-gray-500 dark:text-gray-400">
      Also at
      {showings.map(({ href, time }) => (
        <IntentLink
          key={href}
          href={href}
          className={`inline-flex min-h-11 items-center sm:min-h-8 ${linkClasses}`}
        >
          {time ?? 'another time'}
        </IntentLink>
      ))}
    </p>
  );
}
