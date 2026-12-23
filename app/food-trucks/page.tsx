import { Suspense } from 'react';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import Header from '@/components/Header';
import FooterCredit from '@/components/FooterCredit';
import FoodTruckFinder from '@/components/food-trucks/FoodTruckFinder';
import { getFoodTrucksData } from '@/lib/db/queries/foodTrucks';
import { easternNow, isOverdue } from '@/lib/food-trucks/hours';
import type { FoodTrucksData } from '@/lib/food-trucks/types';
import { buildFoodTrucksJsonLd } from '@/lib/seo/foodTruckJsonLd';
import { SITE_URL } from '@/lib/seo/site';
import { planDay } from '@/components/food-trucks/dayPlan';
import { formatDateEastern } from '@/lib/utils/timezone';

const pageUrl = `${SITE_URL}/food-trucks`;
const title = 'Asheville food trucks: who’s out today and where';
const description =
  'Where Asheville’s food trucks are today and in the days ahead, nearest first, with times and links to each truck and its menu.';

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
  // The picture is opengraph-image.tsx, which both cards use
  twitter: { card: 'summary_large_image', title, description, creator: '@mattbrooksxyz' },
};

export default async function FoodTrucksPage() {
  // Per request: "today" and "Open now" follow the clock
  await connection();

  let data: FoodTrucksData | null = null;
  try {
    data = await getFoodTrucksData();
  } catch (error) {
    console.error('[Food trucks] Failed to load the trucks:', error);
  }

  const now = easternNow();
  const jsonLd =
    data && buildFoodTrucksJsonLd(planDay(data, now.date, now), data.trucks, pageUrl, SITE_URL);

  return (
    <main className="min-h-screen flex flex-col bg-gray-50 dark:bg-gray-950">
      {jsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
        />
      )}
      <Header activeTab="foodTrucks" />

      <div className="flex-grow">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-6">
          <div aria-hidden="true" className="truck-awning -mx-3 -mt-6 sm:-mx-6 lg:-mx-8" />
          <h1 className="mt-4 font-display text-4xl font-extrabold tracking-tight text-gray-900 sm:text-5xl dark:text-gray-100">
            Food trucks
          </h1>

          {data && isOverdue(data.updatedAt, new Date()) && (
            <p className="mt-3 text-sm font-medium text-amber-800 dark:text-amber-300">
              We couldn&apos;t check the trucks&apos; schedules lately, so some stops may be
              missing.
            </p>
          )}

          {data && data.trucks.length + data.stops.length > 0 ? (
            <Suspense fallback={null}>
              <FoodTruckFinder data={data} initialNow={now} />
            </Suspense>
          ) : (
            <div className="mt-6 p-8 text-center bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl">
              <p className="text-gray-600 dark:text-gray-400">
                {data
                  ? 'No food trucks listed yet. Check back soon.'
                  : 'We can’t load the food trucks right now. Please try again shortly.'}
              </p>
            </div>
          )}

          <p className="mt-10 text-center text-xs text-gray-600 dark:text-gray-400">
            Food emoji from{' '}
            <a
              href="https://github.com/jdecked/twemoji"
              className="underline"
              target="_blank"
              rel="noopener noreferrer"
            >
              Twemoji
            </a>
            , CC-BY 4.0
          </p>
          {data?.updatedAt && (
            <p className="mt-1 text-center text-xs text-gray-600 dark:text-gray-400">
              Schedules are checked three times a day, most recently{' '}
              {formatDateEastern(new Date(data.updatedAt), {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })}
            </p>
          )}
        </div>
      </div>

      <footer className="bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 mt-8 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
        <FooterCredit />
        <p>© {new Date().getFullYear()} AVL GO.</p>
      </footer>
    </main>
  );
}
