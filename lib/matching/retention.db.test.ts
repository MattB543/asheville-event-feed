import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { it, expect } from 'vitest';
import { db } from '@/lib/db';
import { matchingEnrichmentItems as items, matchingProfiles, matchingRuns } from '@/lib/db/schema';
import { clearExpiredPayloads } from './retention';
it('clears expired raw fields only, and is safe to repeat', async () => {
  const runId = randomUUID(),
    profileId = randomUUID();
  await db.insert(matchingRuns).values({ id: runId, program: 'tedx', status: 'completed' });
  try {
    await db.insert(matchingProfiles).values({ id: profileId, userId: randomUUID() });
    await db
      .insert(items)
      .values(
        [31, 29].map((age) => ({
          runId,
          profileId,
          sourceKind: 'url',
          sourceValue: 'fixture',
          sourceHash: String(age),
          provider: 'manual',
          status: 'completed',
          normalizedText: 'retained',
          rawPayload: { test: true },
          createdAt: new Date(Date.now() - age * 86400000),
        }))
      );
    await clearExpiredPayloads();
    expect(await clearExpiredPayloads()).toBe(0);
    const saved = await db
      .select()
      .from(items)
      .where(eq(items.runId, runId))
      .orderBy(items.createdAt);
    expect(saved.map((r) => [r.rawPayload, r.normalizedText])).toEqual([
      [null, 'retained'],
      [{ test: true }, 'retained'],
    ]);
  } finally {
    await db.delete(matchingRuns).where(eq(matchingRuns.id, runId));
    await db.delete(matchingProfiles).where(eq(matchingProfiles.id, profileId));
  }
});
