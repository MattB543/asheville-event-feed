import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { ArrowUpRight } from 'lucide-react';
import Header from '@/components/Header';
import FooterCredit from '@/components/FooterCredit';
import { FavoritesSync } from '@/components/holidays/HeartButton';
import AdminControls from '@/components/holidays/AdminControls';
import AdminWallSearch from '@/components/holidays/AdminWallSearch';
import { PreviewLink, PreviewNotice } from '@/components/holidays/Preview';
import { SeasonPreview } from '@/components/seasonal/useSeason';
import Countdown from '@/components/holidays/newyear/Countdown';
import Toast from '@/components/holidays/newyear/Toast';
import Guide from '@/components/holidays/newyear/Guide';
import { display } from '@/components/holidays/newyear/fonts';
import { eventHref, longDay } from '@/lib/holidays/format';
import { loadHolidayGuide } from '@/lib/holidays/page';
import { newYearGuide } from '@/lib/holidays/newYear';
import { holidayWall } from '@/lib/holidays/config';
import { getSeasons } from '@/lib/db/queries/seasonSettings';
import { SITE_URL } from '@/lib/seo/site';
import './new-years.css';

const title = "New Year's Eve in Asheville";
const description =
  "New Year's Eve parties, shows, dinners and countdowns in Asheville, plus New Year's Day hikes and brunches.";

export async function generateMetadata(): Promise<Metadata> {
  // The year being rung in, from the run's New Year's Eve, so Jan 1 still names it
  const year = Number(holidayWall('newyear', await getSeasons()).from.slice(0, 4));
  return {
    title: `${title}: Where to Ring In ${year + 1}`,
    description,
    alternates: { canonical: `${SITE_URL}/new-years` },
    openGraph: {
      title: `${title} ${year}`,
      description,
      url: `${SITE_URL}/new-years`,
      siteName: 'AVL GO',
      type: 'website',
    },
    twitter: { card: 'summary_large_image', title: `${title} ${year}`, description },
  };
}

export default async function NewYearsPage({
  searchParams,
}: {
  searchParams: Promise<{ preview?: string }>;
}) {
  await connection();
  const {
    today,
    from,
    lastDay,
    open,
    previewing,
    canPreview,
    opensOn,
    failed,
    admin,
    addedIds,
    wallLastDay,
    wallEnd,
    shown,
    hiddenHere,
  } = await loadHolidayGuide('newyear', {
    audience: 'all',
    preview: (await searchParams).preview === '1',
  });
  const midnight = new Date(wallEnd.getTime() + 1).toISOString();
  const year = Number(wallLastDay.slice(0, 4)) + 1;
  const events = open && !failed ? newYearGuide(shown, from, lastDay, hiddenHere, addedIds) : [];
  const button =
    'rounded-full bg-[#ffd591] px-5 py-2.5 font-semibold text-[#081026] hover:bg-[#ffe7bf]';

  return (
    <SeasonPreview seasonKey={previewing ? 'newyear' : null}>
      <div className="ny-page dark flex min-h-screen flex-col">
        <FavoritesSync />
        <Header seasonalBadge={<Toast />} />
        {previewing && <PreviewNotice path="/new-years" className={button} />}
        <main className="flex-1">
          <header className="ny-hero">
            <p className="ny-kicker">
              <span aria-hidden="true">✦</span>
              {today > wallLastDay ? 'Welcome' : 'Ring in'} {year}
              <span aria-hidden="true">✦</span>
            </p>
            <h1 className={display.className}>
              New Year’s {today > wallLastDay ? 'Day' : 'Eve'}
              <em>in Asheville</em>
            </h1>
            {open && <Countdown midnight={midnight} />}
          </header>

          <div className="mx-auto w-full max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
            {open && admin && today <= wallLastDay && (
              <AdminWallSearch
                season="newyear"
                onWall={events.flatMap((e) => (e.id && e.date === wallLastDay ? [e.id] : []))}
              />
            )}
            {!open ? (
              <div className="py-12 text-center">
                <p>
                  {opensOn
                    ? `New Year’s plans go up on ${longDay(opensOn)}.`
                    : 'The New Year’s guide is closed for now.'}
                </p>
                {canPreview && <PreviewLink className={button} />}
              </div>
            ) : failed ? (
              <p role="alert" className="py-12 text-center">
                We couldn’t load the events.{' '}
                <a href={previewing ? '?preview=1' : '/new-years'} className="underline">
                  Try again
                </a>
              </p>
            ) : !events.length ? (
              <p className="py-12 text-center">No more New Year’s events are listed yet.</p>
            ) : (
              <Guide
                events={events}
                eve={wallLastDay}
                admin={admin}
                addedIds={admin ? addedIds : []}
              />
            )}

            {admin && hiddenHere.length > 0 && (
              <section className="mt-12 border border-white/20 p-5">
                <h2 className="font-semibold">Hidden from this page (admin only)</h2>
                <ul>
                  {hiddenHere.map((e) => (
                    <li key={e.id} className="mt-3 flex flex-wrap items-center gap-3">
                      <Link className="underline" href={eventHref(e)}>
                        {e.title}
                      </Link>
                      {longDay(e.startDate)}
                      <AdminControls
                        season="newyear"
                        eventId={e.id}
                        added={addedIds.includes(e.id)}
                        hidden
                      />
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <div className="mt-10 text-center">
              <Link
                href="/events"
                className="inline-flex items-center gap-1.5 font-semibold text-[#ffd591] hover:underline"
              >
                Browse all Asheville events <ArrowUpRight size={17} aria-hidden />
              </Link>
            </div>
          </div>
        </main>
        <footer className="border-t border-white/10 py-8 text-center text-sm text-slate-300">
          <FooterCredit />
        </footer>
      </div>
    </SeasonPreview>
  );
}
