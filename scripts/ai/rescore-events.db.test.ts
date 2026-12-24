import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from '../../lib/db';
import { events } from '../../lib/db/schema';

const generateEventScore = vi.fn();
vi.mock('../../lib/ai/scoring', async (original) => ({
  ...(await original<object>()),
  generateEventScore,
}));
vi.mock('../../lib/db/similaritySearch', () => ({
  findSimilarEvents: () => Promise.resolve([]),
}));

const { rescore } = await import('./rescore-events');

describe('scoring events again', () => {
  beforeEach(async () => {
    generateEventScore.mockReset();
    generateEventScore.mockResolvedValue({
      score: 12,
      rarity: 4,
      unique: 4,
      magnitude: 4,
      reason: 'AI.',
      ashevilleWeird: 5,
      social: 5,
    });
    await db.execute(sql`TRUNCATE events CASCADE`);
  });

  /** The event's score after `rescore --apply` */
  async function rescored(values: Partial<typeof events.$inferInsert>, weeks = 1) {
    const rows = await db
      .insert(events)
      .values(
        Array.from({ length: weeks }, (_, week) => ({
          sourceId: `${week}`,
          source: 'AVL_TODAY',
          title: 'Bluegrass Jam',
          location: 'Jack of the Wood',
          startDate: new Date(Date.now() + (week + 1) * 7 * 24 * 60 * 60 * 1000),
          url: `https://example.com/${week}`,
          score: 18,
          ...values,
        }))
      )
      .returning({ id: events.id });
    const line = await rescore(rows[0].id, true);
    const [row] = await db.select().from(events).where(eq(events.id, rows[0].id));
    return { line, score: row.score };
  }

  it('writes a new AI score', async () => {
    expect((await rescored({})).score).toBe(12);
    await db.execute(sql`TRUNCATE events CASCADE`);
    // What clearing an admin's scores leaves
    expect((await rescored({ scoreOverride: {} })).score).toBe(12);
  });

  it('leaves a score an admin or a curator adjusted, and says so', async () => {
    const { line, score } = await rescored({ scoreOverride: { adminOverrides: { rarity: 10 } } });
    expect(score).toBe(18);
    expect(line).toContain('left alone');
    expect(generateEventScore).not.toHaveBeenCalled();
  });

  it('gives daily and weekly events the fixed score, as the cron does', async () => {
    expect((await rescored({ recurringType: 'daily' })).score).toBe(5);
    await db.execute(sql`TRUNCATE events CASCADE`);
    expect((await rescored({}, 3)).score).toBe(5);
    expect(generateEventScore).not.toHaveBeenCalled();
  });
});
