import type { Metadata } from 'next';
import { connection } from 'next/server';
import Link from 'next/link';
import { CalendarPlus, ExternalLink } from 'lucide-react';
import { googleDateUrl } from '@/app/api/camps/ics';
import FooterCredit from '@/components/FooterCredit';
import Header from '@/components/Header';
import ShareButton from '@/components/ShareButton';
import BackToCamps from '@/components/camps/BackToCamps';
import {
  calendarText,
  campDates,
  hasReminder,
  type CampDate,
  type CampDates,
  type WaitingCamp,
} from '@/lib/camps/dates';
import { formatDate, formatTime } from '@/lib/camps/display';
import { listLiveCamps } from '@/lib/db/queries/camps';
import { SITE_URL } from '@/lib/seo/site';

const pageUrl = `${SITE_URL}/camps/dates`;
const title = 'Asheville summer camp sign-up dates, 2027';
const description =
  'When registration opens for 2027 summer camps in and around Asheville, in order, with deadlines and calendar reminders.';

// No images: opengraph-image.tsx draws the next dates
export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: pageUrl },
  openGraph: {
    type: 'website',
    url: pageUrl,
    title,
    description,
    siteName: 'AVL GO',
    locale: 'en_US',
  },
  twitter: { card: 'summary_large_image', title, description, creator: '@mattbrooksxyz' },
};

const FILTERS = [
  { value: null, label: 'All camps' },
  { value: 'day', label: 'Day camps' },
  { value: 'overnight', label: 'Overnight' },
] as const;

const focusRing =
  'rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';
const linkClasses = `inline-flex min-h-8 items-center gap-1 text-sm text-gray-600 dark:text-gray-400 hover:text-brand-600 dark:hover:text-brand-400 ${focusRing}`;
const buttonClasses =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-1.5 text-sm font-medium text-gray-700 dark:text-gray-300 hover:border-brand-400 hover:text-brand-600 dark:hover:border-brand-500 dark:hover:text-brand-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';
const headingClasses =
  'flex flex-wrap items-center gap-x-2 font-semibold leading-6 text-gray-900 dark:text-gray-100';
const cardClasses =
  'rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900';

const noon = (date: string) => new Date(`${date}T12:00:00Z`);
const part = (date: string, options: Intl.DateTimeFormatOptions) =>
  noon(date).toLocaleDateString('en-US', { timeZone: 'UTC', ...options });

function Name({ name, href }: { name: string; href: string | null }) {
  if (!href) return <>{name}</>;
  return (
    <Link href={href} className={`hover:text-brand-600 dark:hover:text-brand-400 ${focusRing}`}>
      {name}
    </Link>
  );
}

function TypeTag({ type }: { type: CampDate['type'] }) {
  if (type === 'day') return null;
  return (
    <span className="rounded-full bg-gray-100 dark:bg-gray-800 px-2 py-0.5 text-xs font-normal text-gray-700 dark:text-gray-300">
      {type === 'both' ? 'Day and overnight' : 'Overnight'}
    </span>
  );
}

function Website({ row }: { row: CampDate }) {
  return (
    <a href={row.url} target="_blank" rel="noopener noreferrer" className={linkClasses}>
      Website
      <span className="sr-only"> of {row.name}</span>
      <ExternalLink size={13} aria-hidden="true" />
    </a>
  );
}

/** One date: the day on the left, what happens and what to do about it on the right. */
function DateRow({ row }: { row: CampDate }) {
  const date = row.date!;
  const time = formatTime(row.time);
  const opens = (row.kind === 'opens' || row.kind === 'early') && !row.unsure;
  return (
    <li id={row.id} className="flex gap-3 p-3 sm:gap-4 sm:p-4 scroll-mt-24">
      <div
        className={`flex h-16 w-14 shrink-0 flex-col items-center justify-center rounded-lg text-center ${
          opens
            ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100'
            : 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200'
        }`}
      >
        {row.month ? (
          <>
            <span className="text-lg font-bold leading-6">{part(date, { month: 'short' })}</span>
            <span className="text-xs leading-4">no day yet</span>
          </>
        ) : (
          <>
            <span className="text-xs leading-4">{part(date, { month: 'short' })}</span>
            <span className="text-2xl font-bold leading-7">{part(date, { day: 'numeric' })}</span>
            <span className="text-xs leading-4">{part(date, { weekday: 'short' })}</span>
          </>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <h3 className={headingClasses}>
          <Name name={row.name} href={row.href} />
          <TypeTag type={row.type} />
        </h3>
        <p
          className={
            opens
              ? 'font-medium text-emerald-800 dark:text-emerald-300'
              : 'font-medium text-gray-800 dark:text-gray-200'
          }
        >
          {row.what}
          {time && ` at ${time}`}
        </p>
        {row.note && <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">{row.note}</p>}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 sm:gap-x-4">
          <Website row={row} />
          {hasReminder(row) && (
            <>
              <a
                href={googleDateUrl({ ...calendarText(row), date, end: row.end }, row.time)}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className={linkClasses}
              >
                <CalendarPlus size={14} aria-hidden="true" />
                Google
                <span className="sr-only"> Calendar: add {calendarText(row).summary}</span>
              </a>
              <a
                href={`/api/camps/dates?id=${encodeURIComponent(row.id)}`}
                rel="nofollow"
                className={linkClasses}
              >
                <CalendarPlus size={14} aria-hidden="true" />
                {/* One line on a phone, where the .ics is for Apple's calendar */}
                <span>
                  Apple<span className="hidden sm:inline"> / Outlook</span>
                </span>
                <span className="sr-only"> calendar: add {calendarText(row).summary}</span>
              </a>
            </>
          )}
        </div>
      </div>
    </li>
  );
}

function SideCard({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24">
      <h2 id={`${id}-title`} className="text-lg font-bold text-gray-900 dark:text-gray-100">
        {title}
      </h2>
      {note && <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{note}</p>}
      <ul className={`mt-3 divide-y divide-gray-100 dark:divide-gray-800 ${cardClasses}`}>
        {children}
      </ul>
    </section>
  );
}

function OpenRow({ row }: { row: CampDate }) {
  return (
    <li className="p-3">
      <h3 className={headingClasses}>
        <Name name={row.name} href={row.href} />
        <TypeTag type={row.type} />
      </h3>
      <p className="text-sm text-gray-600 dark:text-gray-400">
        {[row.what, row.note].filter(Boolean).join('. ')}
      </p>
      <Website row={row} />
    </li>
  );
}

function WaitingRow({ row }: { row: WaitingCamp }) {
  return (
    <li className="p-3">
      <h3 className={headingClasses}>
        <Name name={row.name} href={row.href} />
        <TypeTag type={row.type} />
      </h3>
      <p className="text-sm text-gray-600 dark:text-gray-400">{row.text}</p>
    </li>
  );
}

export default async function CampDatesPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string | string[] }>;
}) {
  // Per request: a date passes at its own time
  await connection();
  const { type } = await searchParams;
  const filter = FILTERS.find(({ value }) => value !== null && value === type)?.value ?? null;

  let dates: CampDates;
  try {
    dates = campDates(await listLiveCamps(), new Date());
  } catch (error) {
    // The hand-kept dates don't need the database
    console.error('[Camps] Dates page fell back to the committed list:', error);
    dates = campDates([], new Date());
  }
  const shown = <T extends { type: CampDate['type'] }>(rows: T[]) =>
    filter ? rows.filter((row) => row.type === filter || row.type === 'both') : rows;
  const ahead = shown(dates.ahead);
  const open = shown(dates.open);
  const waiting = shown(dates.waiting);
  const months = [...new Set(ahead.map((row) => row.date!.slice(0, 7)))];

  const feed = `${SITE_URL}/api/camps/dates`;
  const webcal = feed.replace(/^https?:/, 'webcal:');
  const read = [...dates.open, ...dates.ahead]
    .flatMap((row) => (row.read ? [row.read] : []))
    .reduce((a, b) => (a > b ? a : b), '');

  return (
    <main className="min-h-screen flex flex-col bg-gray-50 dark:bg-gray-950">
      <Header activeTab="camps" />

      <div className="flex-grow">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-10">
          <BackToCamps />
          <h1 className="mt-3 text-2xl sm:text-3xl font-bold text-gray-900 dark:text-gray-100">
            {title}
          </h1>
          <p className="mt-2 max-w-2xl text-gray-600 dark:text-gray-400">
            When registration opens for camps in and around Asheville, in order. Read from the
            camps’ own sites with AI’s help{read && `, most recently on ${formatDate(read, true)}`}.
            All times are Eastern. Dates can change, so check with the camp.
          </p>

          <div className="mt-4 flex flex-wrap gap-2">
            <a
              href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className={buttonClasses}
            >
              <CalendarPlus size={15} aria-hidden="true" />
              All dates in Google Calendar
            </a>
            <a href={webcal} rel="nofollow" className={buttonClasses}>
              <CalendarPlus size={15} aria-hidden="true" />
              In Apple / Outlook
            </a>
            <span className="relative inline-flex items-center">
              <ShareButton path="/camps/dates" title={title} size="md" />
            </span>
          </div>

          <nav aria-label="Camp type" className="mt-6 flex flex-wrap gap-2">
            {FILTERS.map(({ value, label }) => (
              <Link
                key={label}
                href={value ? `/camps/dates?type=${value}` : '/camps/dates'}
                aria-current={filter === value ? 'page' : undefined}
                scroll={false}
                className={`inline-flex min-h-9 items-center rounded-full px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  filter === value
                    ? 'bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-900'
                    : 'bg-gray-200/70 text-gray-700 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'
                }`}
              >
                {label}
              </Link>
            ))}
          </nav>

          {/* Beside the dates from lg; below them, a long way down, on a phone */}
          <p className="mt-4 flex flex-wrap gap-x-4 text-sm font-medium text-brand-700 dark:text-brand-300 lg:hidden">
            {open.length > 0 && (
              <a href="#open" className={`underline underline-offset-2 ${focusRing}`}>
                Already open ({open.length})
              </a>
            )}
            {waiting.length > 0 && (
              <a href="#waiting" className={`underline underline-offset-2 ${focusRing}`}>
                No 2027 date yet ({waiting.length})
              </a>
            )}
          </p>

          <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="space-y-8">
              {months.length === 0 && (
                <p className={`p-6 text-gray-600 dark:text-gray-400 ${cardClasses}`}>
                  No sign-up dates ahead right now.
                </p>
              )}
              {months.map((month) => (
                <section key={month} aria-labelledby={`month-${month}`}>
                  <h2
                    id={`month-${month}`}
                    className="text-lg font-bold text-gray-900 dark:text-gray-100"
                  >
                    {part(`${month}-01`, { month: 'long', year: 'numeric' })}
                  </h2>
                  <ul
                    className={`mt-3 divide-y divide-gray-100 dark:divide-gray-800 ${cardClasses}`}
                  >
                    {ahead
                      .filter((row) => row.date!.startsWith(month))
                      .map((row) => (
                        <DateRow key={row.id} row={row} />
                      ))}
                  </ul>
                </section>
              ))}
            </div>

            <div className="space-y-8">
              {open.length > 0 && (
                <SideCard
                  id="open"
                  title="Already open"
                  note="Some may have filled up since. The camp will know."
                >
                  {open.map((row) => (
                    <OpenRow key={row.id} row={row} />
                  ))}
                </SideCard>
              )}
              {waiting.length > 0 && (
                <SideCard id="waiting" title="No 2027 date yet">
                  {waiting.map((row) => (
                    <WaitingRow key={row.id} row={row} />
                  ))}
                </SideCard>
              )}
              <p className="text-sm text-gray-600 dark:text-gray-400">
                These aren’t all of them:{' '}
                <Link
                  href="/camps?reg=open"
                  className={`font-medium underline underline-offset-2 ${focusRing}`}
                >
                  see every camp taking sign-ups
                </Link>
                , or{' '}
                <Link
                  href="/camps"
                  className={`font-medium underline underline-offset-2 ${focusRing}`}
                >
                  every camp near Asheville
                </Link>
                .
              </p>
            </div>
          </div>
        </div>
      </div>

      <footer className="bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 mt-8 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
        <FooterCredit />
        <p>© {new Date().getFullYear()} AVL GO.</p>
      </footer>
    </main>
  );
}
