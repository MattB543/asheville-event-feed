import { afterEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// As Next's own: one entry per key
const cache = new Map<string, unknown>();
vi.mock('next/cache', () => ({
  unstable_cache: (load: () => Promise<unknown>, key: string[]) => () => {
    const entry = cache.get(key.join()) ?? load();
    cache.set(key.join(), entry);
    return entry;
  },
}));
const queryTop30CategoryEvents = vi.fn((category: string) =>
  Promise.resolve([{ id: category, at: new Date().toISOString() }])
);
vi.mock('@/lib/db/queries/events', () => ({ queryTop30CategoryEvents, TOP30_MAX_CANDIDATES: 200 }));

const { GET } = await import('./route');
const get = (category: string) =>
  GET(new NextRequest(`http://localhost/api/events/top30?category=${category}`));

afterEach(() => {
  vi.useRealTimers();
});

it('keeps a list for one Eastern day, and lets shared caches keep it only minutes', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T04:50:00Z') }); // 11:50 PM
  const before = await get('overall');
  expect(before.headers.get('cache-control')).toBe('public, s-maxage=300');
  await get('overall');
  await get('weird');
  expect(queryTop30CategoryEvents.mock.calls.map(([category]) => category)).toEqual([
    'overall',
    'weird',
  ]);

  vi.setSystemTime(new Date('2026-12-24T05:01:00Z')); // 12:01 AM
  expect(await (await get('overall')).json()).not.toEqual(await before.json());
});
