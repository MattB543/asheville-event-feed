import { unstable_cache } from 'next/cache';
import { sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { foodTruckReviews } from '@/lib/db/schema';
import { reviewsUrl, type ReadScore } from '@/lib/food-trucks/reviews';
import type { FoodTruck, FoodTrucksData, ReviewSite } from '@/lib/food-trucks/types';

/** A score not read again for this long is hidden. Each truck's turn comes every three weeks. */
const STALE_AFTER_MS = 60 * 24 * 60 * 60 * 1000;

export interface StoredReview extends ReadScore {
  truckKey: string;
  site: ReviewSite;
  /** ISO, so it's the same from the cache */
  checkedAt: string;
}

/** Saves what a run read. A truck it couldn't read keeps its old score until that goes stale. */
export async function saveReviews(rows: Omit<StoredReview, 'checkedAt'>[]): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(foodTruckReviews)
    .values(rows)
    .onConflictDoUpdate({
      target: [foodTruckReviews.truckKey, foodTruckReviews.site],
      set: { score: sql`excluded.score`, count: sql`excluded.count`, checkedAt: sql`now()` },
    });
}

export async function queryReviews(): Promise<StoredReview[]> {
  const rows = await db.select().from(foodTruckReviews);
  return rows.map((row) => ({ ...row, checkedAt: row.checkedAt.toISOString() }));
}

export const getStoredReviews = unstable_cache(queryReviews, ['food-truck-reviews', 'v1'], {
  tags: ['food-trucks'],
  revalidate: 3600,
});

/** What the page shows: fresh scores of the pages trucks.json still links */
export function currentReviews(
  rows: StoredReview[],
  trucks: FoodTruck[],
  now: Date
): FoodTrucksData['reviews'] {
  const byKey = new Map(trucks.map((truck) => [truck.key, truck]));
  const reviews: FoodTrucksData['reviews'] = {};
  for (const { truckKey, site, score, count, checkedAt } of rows) {
    const truck = byKey.get(truckKey);
    const url = truck && reviewsUrl(truck, site);
    if (!url || now.getTime() - Date.parse(checkedAt) > STALE_AFTER_MS) continue;
    reviews[truckKey] = { ...reviews[truckKey], [site]: { score, count, url } };
  }
  return reviews;
}
