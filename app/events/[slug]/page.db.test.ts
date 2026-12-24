import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import type { ComponentProps, ReactElement } from 'react';
import { db } from '@/lib/db';
import { events } from '@/lib/db/schema';
import { generateEventSlug } from '@/lib/utils/slugify';
import type { ScoreOverride } from '@/lib/utils/scoreCalculation';
import type EventPageClient from './EventPageClient';

const getUser = vi.fn();
const isUserVerifiedCurator = vi.fn();

// Next's cache and request only work inside Next
vi.mock('next/cache', () => ({ unstable_cache: (load: unknown) => load }));
vi.mock('next/server', async (original) => ({
  ...(await original<object>()),
  connection: () => Promise.resolve(),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: () => ({ auth: { getUser } }) }));
vi.mock('@/lib/supabase/curatorProfile', () => ({ isUserVerifiedCurator }));
vi.mock('@/lib/utils/admin', () => ({ isAdmin: (id?: string) => id === 'admin-id' }));
vi.mock('./EventPageClient', () => ({ default: () => null }));

const { default: EventPage } = await import('./page');
const { queryFilteredEvents, queryTop30Events } = await import('@/lib/db/queries/events');

const PRIVATE = /Private note|admin-id|curator-id/;
const OVERRIDE: ScoreOverride = {
  adminOverrides: { rarity: 9, reason: 'Private note', setBy: 'admin-id', setAt: '2026-12-01' },
  curatorBoosts: [{ curatorId: 'curator-id', unique: 1, boostedAt: '2026-12-01' }],
};
const EVENT = {
  id: 'd0d0d0d0-0000-4000-8000-000000000001',
  sourceId: '1',
  source: 'AVL_TODAY',
  title: 'Concert',
  location: 'Eulogy, 10 Buxton Ave, Asheville, NC',
  startDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
  url: 'https://example.com/1',
  score: 22,
  scoreRarity: 5,
  scoreUnique: 6,
  scoreMagnitude: 6,
  scoreAshevilleWeird: 5,
  scoreSocial: 5,
  scoreOverride: OVERRIDE,
};

/** What the page sends the browser of this viewer */
async function propsFor(userId: string | null) {
  getUser.mockResolvedValue({ data: { user: userId && { id: userId } } });
  isUserVerifiedCurator.mockResolvedValue(userId === 'curator');
  const slug = generateEventSlug(EVENT.title, EVENT.startDate, EVENT.id);
  const page = (await EventPage({ params: Promise.resolve({ slug }) })) as ReactElement<{
    children: ReactElement[];
  }>;
  return page.props.children.at(-1)!.props as ComponentProps<typeof EventPageClient>;
}

describe("an admin's adjustment of a score", () => {
  beforeEach(async () => {
    await db.execute(sql`TRUNCATE events CASCADE`);
    await db.insert(events).values(EVENT);
  });

  it('reaches only admins on the event page', async () => {
    expect((await propsFor('admin-id')).scoreOverride).toEqual(OVERRIDE);
    for (const viewer of [null, 'someone', 'curator']) {
      const props = await propsFor(viewer);
      expect(props.event.score).toBe(22);
      expect(JSON.stringify(props)).not.toMatch(PRIVATE);
    }
  });

  it('is in neither the feed nor the Top 30, whose scores include it', async () => {
    const feed = (await queryFilteredEvents({})).events;
    const { overall, weird, social } = await queryTop30Events();
    for (const list of [feed, overall, weird, social]) {
      expect(list.map(({ score }) => score)).toEqual([22]);
      expect(JSON.stringify(list)).not.toMatch(PRIVATE);
    }
  });
});
