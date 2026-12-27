import type { FoodTruck, ReviewSite } from './types';

/**
 * Review scores for the trucks' popups and cards: stars on Google, and the share who recommend a
 * truck on Facebook (it has no stars). scripts/food-trucks/reviews.ts reads a third of the trucks
 * each week in an ordinary, signed-out Chrome. Only the score and the count are kept, never a review.
 */

/** Fewer reviews than this get a link and no stars: two people's 5.0 says little */
export const FEWEST_REVIEWS = 10;

/** Trucks a weekly run reads: about 100 have reviews, so each gets its turn every three weeks */
export const TRUCKS_A_WEEK = 34;

/**
 * The trucks whose turn it is, longest unread first. A truck with neither a Google listing nor a
 * saved score is left out: its Facebook page had none to read.
 */
export function trucksDue(
  trucks: FoodTruck[],
  saved: { truckKey: string; checkedAt: string }[]
): FoodTruck[] {
  const lastRead = new Map<string, number>();
  for (const { truckKey, checkedAt } of saved) {
    lastRead.set(truckKey, Math.max(lastRead.get(truckKey) ?? 0, Date.parse(checkedAt)));
  }
  return trucks
    .filter((truck) => truck.googleCid || lastRead.has(truck.key))
    .sort((a, b) => (lastRead.get(a.key) ?? 0) - (lastRead.get(b.key) ?? 0))
    .slice(0, TRUCKS_A_WEEK);
}

/** The page with a truck's own reviews, or null when it has none on that site */
export function reviewsUrl(truck: FoodTruck, site: ReviewSite): string | null {
  if (site === 'google') {
    return truck.googleCid ? `https://www.google.com/maps?cid=${truck.googleCid}` : null;
  }
  if (!truck.facebookUrl || truck.facebookShared) return null;
  const { pathname, searchParams } = new URL(truck.facebookUrl);
  // /profile.php?id=<number>, /people/<name>/<number> and /p/<name>-<number>, or the page's name
  const id = searchParams.get('id') ?? pathname.match(/^\/(?:p|people)\/.*?(\d{8,})\/?$/)?.[1];
  return id
    ? `https://www.facebook.com/profile.php?id=${id}&sk=reviews`
    : `https://www.facebook.com${pathname.replace(/\/$/, '')}/reviews`;
}

export interface ReadScore {
  score: number;
  count: number;
}

const toCount = (text: string) =>
  Math.round(parseFloat(text.replace(/,/g, '')) * (/k$/i.test(text) ? 1000 : 1));

/** From the text of a Google Maps listing: "Master BBQ AVL 4.8 (86) Filipino restaurant" */
export function parseGoogle(text: string): ReadScore | null {
  // Further down are other businesses, with scores of their own
  const top = text.split(/\bOverview\b/)[0];
  const match = top.match(/\b([1-5]\.\d)\s*\(([\d.,]+K?)\)/i);
  return match && { score: Number(match[1]), count: toCount(match[2]) };
}

/** From the text of a Facebook page: "98% recommend (124 reviews)" */
export function parseFacebook(text: string): ReadScore | null {
  const match = text.match(/\b(\d{1,3})% recommend \(([\d.,]+K?) reviews?\)/i);
  return match && { score: Number(match[1]), count: toCount(match[2]) };
}
