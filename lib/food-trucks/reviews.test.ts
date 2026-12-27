import { describe, expect, it } from 'vitest';
import { parseFacebook, parseGoogle, reviewsUrl, TRUCKS_A_WEEK, trucksDue } from './reviews';
import type { FoodTruck } from './types';

const truck = (fields: Partial<FoodTruck>) => ({ facebookUrl: null, ...fields }) as FoodTruck;

describe('parseGoogle', () => {
  it('reads the stars and the count', () => {
    expect(
      parseGoogle('See photos Master BBQ AVL 4.8 (86) Filipino restaurant· Overview Reviews About')
    ).toEqual({ score: 4.8, count: 86 });
    expect(parseGoogle('Mehfil\n4.8\n(1,743)\nIndian restaurant\nOverview')).toEqual({
      score: 4.8,
      count: 1743,
    });
    expect(parseGoogle('Mehfil 4.8 (1.7K) Overview')).toEqual({ score: 4.8, count: 1700 });
  });

  it("doesn't take another business's score for a listing without reviews", () => {
    expect(
      parseGoogle(
        'The Royall Vegan Restaurant Overview About People also search for Plant 4.7 (900)'
      )
    ).toBeNull();
  });
});

describe('parseFacebook', () => {
  it('reads the share who recommend it and the count', () => {
    expect(parseFacebook('Photos\n98% recommend (124 reviews)')).toEqual({ score: 98, count: 124 });
    expect(parseFacebook('100% recommend (1 review)')).toEqual({ score: 100, count: 1 });
    expect(parseFacebook('96% recommend (1.2K reviews)')).toEqual({ score: 96, count: 1200 });
  });

  it('gives nothing for a page without a score yet', () => {
    expect(parseFacebook('Not yet rated (3 reviews)')).toBeNull();
  });
});

describe('trucksDue', () => {
  const keys = (list: FoodTruck[]) => list.map(({ key }) => key);
  const listed = (key: string) => truck({ key, googleCid: '1' });

  it('takes the ones that waited longest, starting with any never read', () => {
    const saved = [
      { truckKey: 'recent', checkedAt: '2026-12-21T05:00:00.000Z' },
      { truckKey: 'old', checkedAt: '2026-12-07T05:00:00.000Z' },
    ];
    const trucks = [listed('recent'), listed('old'), listed('new'), truck({ key: 'no-reviews' })];
    expect(keys(trucksDue(trucks, saved))).toEqual(['new', 'old', 'recent']);
  });

  it("counts a truck's latest read on either site, and one with only a Facebook score", () => {
    const saved = [
      { truckKey: 'both', checkedAt: '2026-11-01T05:00:00.000Z' },
      { truckKey: 'both', checkedAt: '2026-12-21T05:00:00.000Z' },
      { truckKey: 'facebook-only', checkedAt: '2026-12-14T05:00:00.000Z' },
    ];
    const trucks = [listed('both'), truck({ key: 'facebook-only' })];
    expect(keys(trucksDue(trucks, saved))).toEqual(['facebook-only', 'both']);
  });

  it('gets through a hundred trucks in three weekly runs', () => {
    const trucks = Array.from({ length: 100 }, (_, i) => listed(`truck-${i}`));
    const saved: { truckKey: string; checkedAt: string }[] = [];
    for (const day of ['07', '14', '21']) {
      const due = trucksDue(trucks, saved);
      expect(due).toHaveLength(TRUCKS_A_WEEK);
      saved.push(...keys(due).map((truckKey) => ({ truckKey, checkedAt: `2026-12-${day}` })));
    }
    expect(new Set(saved.map(({ truckKey }) => truckKey)).size).toBe(100);
  });
});

describe('reviewsUrl', () => {
  it('links the listing we matched, and nothing for a truck without one', () => {
    expect(reviewsUrl(truck({ googleCid: '123' }), 'google')).toBe(
      'https://www.google.com/maps?cid=123'
    );
    expect(reviewsUrl(truck({}), 'google')).toBeNull();
  });

  it('finds the reviews tab for every shape of Facebook link', () => {
    const url = (facebookUrl: string) => reviewsUrl(truck({ facebookUrl }), 'facebook');
    expect(url('https://www.facebook.com/molka.gt/')).toBe(
      'https://www.facebook.com/molka.gt/reviews'
    );
    const byId = 'https://www.facebook.com/profile.php?id=61579201807346&sk=reviews';
    expect(url('https://www.facebook.com/profile.php?id=61579201807346')).toBe(byId);
    expect(url('https://www.facebook.com/p/Some-Truck-61579201807346/')).toBe(byId);
    expect(url('https://www.facebook.com/people/Some-Truck/61579201807346/')).toBe(byId);
  });

  it("leaves out a Facebook page that is another business's too", () => {
    expect(
      reviewsUrl(
        truck({ facebookUrl: 'https://www.facebook.com/cafe', facebookShared: true }),
        'facebook'
      )
    ).toBeNull();
  });
});
