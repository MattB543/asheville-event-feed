import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { events } from '@/lib/db/schema';

// Runs while the AI "writes" a summary
let meanwhile: () => Promise<unknown> = () => Promise.resolve();
const embed = vi.fn((): Promise<number[] | null> => Promise.resolve(null));

vi.mock('@/lib/ai/provider-clients', async (original) => ({
  ...(await original<object>()),
  isOpenRouterEnabled: () => true,
}));
vi.mock('@/lib/ai/tagAndSummarize', async (original) => ({
  ...(await original<object>()),
  generateTagsAndSummary: async () => {
    await meanwhile();
    return { ok: true, tags: ['Live Music', 'Bluegrass'], summary: 'New.', onlineOnly: false };
  },
}));
vi.mock('@/lib/ai/embedding', async (original) => ({
  ...(await original<object>()),
  generateEmbedding: embed,
}));
const score = vi.fn((): Promise<null> => Promise.resolve(null));
vi.mock('@/lib/ai/scoring', async (original) => ({
  ...(await original<object>()),
  generateEventScore: score,
}));
vi.mock('@/lib/cache/invalidation', () => ({ invalidateEventsCache: () => {} }));

process.env.CRON_SECRET = 'a-secret-for-the-test';
delete process.env.POSTMARK_API_KEY;
const { GET } = await import('./route');
const runCron = () =>
  GET(
    new Request('http://localhost/api/cron/ai', {
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
    })
  );

describe('the AI job writing tags and summaries', () => {
  beforeEach(async () => {
    meanwhile = () => Promise.resolve();
    score.mockClear();
    await db.execute(sql`TRUNCATE events CASCADE`);
  });

  async function insert(values: Partial<typeof events.$inferInsert>): Promise<string> {
    const [row] = await db
      .insert(events)
      .values({
        sourceId: 'x',
        source: 'AVL_TODAY',
        title: 'Breakfast for Dinner',
        description: 'A five-piece bluegrass band.',
        startDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        url: `https://example.com/${Math.random()}`,
        ...values,
      })
      .returning({ id: events.id });
    return row.id;
  }
  const read = async (id: string) => (await db.select().from(events).where(eq(events.id, id)))[0];

  it('keeps scores retryable and reports a failed scoring pass', async () => {
    const id = await insert({
      aiSummary: 'Summary',
      tags: ['Dining'],
      embedding: Array(1536).fill(0.5),
    });
    for (const outcome of ['null', 'throw']) {
      if (outcome === 'throw') score.mockRejectedValueOnce(new Error('temporary failure'));
      expect((await runCron()).status).toBe(500);
      const row = await read(id);
      expect(row).toMatchObject({ score: null, scoreReason: null });
      expect(row.aiNextAttemptAt?.getTime()).toBeGreaterThan(Date.now());
      expect((await runCron()).status).toBe(200);
      await db
        .update(events)
        .set({ aiNextAttemptAt: new Date(0) })
        .where(eq(events.id, id));
    }
    expect(score).toHaveBeenCalledTimes(2);
  });

  it('reaches a fresh event despite more than one batch of deferred scores', async () => {
    const input = { aiSummary: 'Summary', tags: ['Dining'], embedding: Array(1536).fill(0.5) };
    await db.insert(events).values(
      Array.from({ length: 51 }, (_, i) => ({
        ...input,
        title: 'Deferred ' + i,
        sourceId: 'later-' + i,
        source: 'AVL_TODAY',
        url: 'https://example.org/later-' + i,
        startDate: new Date(Date.now() + 86400000),
        aiAttempts: 3,
        aiNextAttemptAt: new Date(Date.now() + 3600000),
      }))
    );
    const id = await insert(input);
    await runCron();
    expect(score).toHaveBeenCalledOnce();
    expect((await read(id)).aiAttempts).toBe(1);
  });
  it('reports failure when embeddings fail and nothing reaches scoring', async () => {
    await insert({ aiSummary: 'Summary', tags: ['Dining'] });
    expect((await runCron()).status).toBe(500);
    expect(score).not.toHaveBeenCalled();
  });
  it('tags an event again when its summary is written again, keeping holiday tags', async () => {
    const id = await insert({ score: 12, tags: ['Dining', 'Christmas'] });
    expect((await runCron()).status).toBe(200);
    expect(await read(id)).toMatchObject({
      aiSummary: 'New.',
      tags: ['Live Music', 'Bluegrass', 'Christmas'],
    });
  });

  it('leaves the tags an event came with', async () => {
    const byHand = await insert({ tags: ['Dining'] });
    const camp = await insert({ source: 'CAMPS', score: 12, tags: ['Summer Camp', 'Family'] });
    await runCron();
    expect(await read(byHand)).toMatchObject({ aiSummary: 'New.', tags: ['Dining'] });
    expect(await read(camp)).toMatchObject({ aiSummary: 'New.', tags: ['Summer Camp', 'Family'] });
  });

  it('writes nothing onto an event whose title or description changed meanwhile', async () => {
    const id = await insert({});
    for (const change of [{ title: 'Open Mic' }, { description: 'New text.' }]) {
      meanwhile = () => db.update(events).set(change).where(eq(events.id, id));
      await runCron();
      expect(await read(id)).toMatchObject({ aiSummary: null, tags: null });
    }
  });

  it('writes no embedding onto an event whose title changed meanwhile', async () => {
    const id = await insert({ aiSummary: 'Old.', tags: ['Live Music'] });
    embed.mockImplementationOnce(async () => {
      await db.update(events).set({ title: 'Open Mic' }).where(eq(events.id, id));
      return Array.from({ length: 1536 }, () => 0.5);
    });
    await runCron();
    expect(embed).toHaveBeenCalled();
    expect((await read(id)).embedding).toBeNull();
  });
});
