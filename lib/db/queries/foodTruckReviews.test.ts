import { describe, expect, it } from 'vitest';
import type { FoodTruck } from '@/lib/food-trucks/types';
import { currentReviews, type StoredReview } from './foodTruckReviews';

const now = new Date('2026-12-26T12:00:00Z');
const trucks = [
  { key: 'rover', googleCid: '7', facebookUrl: 'https://www.facebook.com/rover' },
  { key: 'cafe', facebookUrl: 'https://www.facebook.com/cafe', facebookShared: true },
] as FoodTruck[];
const row = (fields: Partial<StoredReview>): StoredReview => ({
  truckKey: 'rover',
  site: 'google',
  score: 4.8,
  count: 86,
  checkedAt: '2026-12-21T05:00:00.000Z',
  ...fields,
});

describe('currentReviews', () => {
  it('gives each truck its scores with where to read them', () => {
    const rows = [row({}), row({ site: 'facebook', score: 98, count: 124 })];
    expect(currentReviews(rows, trucks, now)).toEqual({
      rover: {
        google: { score: 4.8, count: 86, url: 'https://www.google.com/maps?cid=7' },
        facebook: { score: 98, count: 124, url: 'https://www.facebook.com/rover/reviews' },
      },
    });
  });

  it('drops old scores, trucks that are gone and pages that are no longer theirs', () => {
    const rows = [
      row({ checkedAt: '2026-10-20T05:00:00.000Z' }),
      row({ truckKey: 'gone' }),
      row({ truckKey: 'cafe', site: 'facebook' }),
    ];
    expect(currentReviews(rows, trucks, now)).toEqual({});
  });
});
