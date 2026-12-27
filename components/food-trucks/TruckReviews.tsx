import type { ReactNode } from 'react';
import { Star } from 'lucide-react';
import { FEWEST_REVIEWS } from '@/lib/food-trucks/reviews';
import type { FoodTrucksData, TruckReviews } from '@/lib/food-trucks/types';

type Reviews = FoodTrucksData['reviews'][string] | undefined;

const enough = (reviews?: TruckReviews) => !!reviews && reviews.count >= FEWEST_REVIEWS;
const number = (count: number) => count.toLocaleString('en-US');

const StarIcon = () => (
  <Star size={14} aria-hidden="true" className="shrink-0 fill-amber-400 text-amber-500" />
);

/** A truck's Google stars on its card: "4.8 (86)". Nothing without enough reviews. */
export function CardStars({ reviews }: { reviews: Reviews }) {
  const google = reviews?.google;
  if (!google || !enough(google)) return null;
  return (
    <span className="flex items-center gap-1 text-[13.5px] text-gray-600 dark:text-gray-400">
      <StarIcon />
      <b className="font-semibold text-gray-900 dark:text-gray-100">{google.score.toFixed(1)}</b>
      <span aria-hidden="true">({number(google.count)})</span>
      <span className="sr-only">stars from {number(google.count)} Google reviews</span>
    </span>
  );
}

/**
 * A truck's reviews in its popup, each linked to its site: its Google stars, and the share who
 * recommend it on Facebook, which has no stars. That share is nearly always 94 to 100%, so it stays
 * off the cards.
 */
export default function TruckReviewLinks({ name, reviews }: { name: string; reviews: Reviews }) {
  const { google, facebook } = reviews ?? {};
  if (!google && !facebook) return null;
  return (
    <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-600 dark:text-gray-400">
      {google && (
        <span className="flex items-center gap-1.5">
          {enough(google) && (
            <span className="flex items-center gap-1">
              <StarIcon />
              <b className="font-semibold text-gray-900 dark:text-gray-100">
                {google.score.toFixed(1)}
              </b>
              <span className="sr-only">stars</span>
            </span>
          )}
          <ReviewsLink url={google.url}>
            {countOf(google, 'Google')}
            <span className="sr-only"> of {name}</span>
          </ReviewsLink>
        </span>
      )}
      {facebook && (
        <ReviewsLink url={facebook.url}>
          {enough(facebook) ? (
            <>
              {facebook.score}% recommend <span className="sr-only">{name} </span>on FB (
              {number(facebook.count)}
              <span className="sr-only"> reviews</span>)
            </>
          ) : (
            <>
              {countOf(facebook, 'Facebook')}
              <span className="sr-only"> of {name}</span>
            </>
          )}
        </ReviewsLink>
      )}
    </p>
  );
}

const countOf = ({ count }: TruckReviews, site: string) =>
  `${number(count)} ${site} ${count === 1 ? 'review' : 'reviews'}`;

const ReviewsLink = ({ url, children }: { url: string; children: ReactNode }) => (
  <a href={url} target="_blank" rel="noopener noreferrer" className="truck-link">
    {children}
  </a>
);
