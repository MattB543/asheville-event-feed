import { Suspense } from 'react';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import Header from '@/components/Header';
import FooterCredit from '@/components/FooterCredit';
import FoodTruckFinder from '@/components/food-trucks/FoodTruckFinder';
import { getFoodTrucksData } from '@/lib/db/queries/foodTrucks';
import { easternNow, isOverdue } from '@/lib/food-trucks/hours';
import type { FoodTrucksData } from '@/lib/food-trucks/types';
import { SITE_URL } from '@/lib/seo/site';
import { formatDateEastern } from '@/lib/utils/timezone';

const pageUrl = `${SITE_URL}/food-trucks`;
const title = 'Asheville food trucks: who’s out today and where';
const description =
  'Where Asheville’s food trucks are today and in the days ahead, with times, a map, and links to each truck and its menu.';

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
    images: [{ url: '/avlgo-og.png', width: 1200, height: 630, alt: 'AVL GO' }],
  },
  twitter: {
    card: 'summary_large_image',
    title,
    description,
    images: ['/avlgo-og.png'],
    creator: '@mattbrooksxyz',
  },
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

  return (
    <main className="min-h-screen flex flex-col bg-gray-50 dark:bg-gray-950">
      <Header activeTab="foodTrucks" />

      <div className="flex-grow">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-6 pb-10">
          <h1 className="text-lg sm:text-2xl font-bold text-gray-900 dark:text-gray-100">
            Food trucks
          </h1>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
            Who&apos;s out around Asheville, where, and what they&apos;re serving. Plans change with
            the weather, so check the truck&apos;s own page before you drive far.
          </p>

          {data && isOverdue(data.updatedAt, new Date()) && (
            <p className="mt-3 text-sm font-medium text-amber-800 dark:text-amber-300">
              We couldn&apos;t check the trucks&apos; schedules lately, so some stops may be
              missing.
            </p>
          )}

          {data && data.trucks.length + data.stops.length > 0 ? (
            <Suspense fallback={null}>
              <FoodTruckFinder data={data} initialNow={easternNow()} />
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

          {data?.updatedAt && (
            <p className="mt-6 text-center text-xs text-gray-600 dark:text-gray-400">
              Stops last checked{' '}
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
