import { and, isNotNull, lt } from 'drizzle-orm';
import { db } from '@/lib/db';
import { matchingEnrichmentItems as items } from '@/lib/db/schema';

export async function clearExpiredPayloads(days = 30) {
  if (!Number.isInteger(days) || days < 1)
    throw new Error('Retention must be a positive number of days');
  const cutoff = new Date(Date.now() - days * 86400000);
  const cleared = await db
    .update(items)
    .set({ rawPayload: null, updatedAt: new Date() })
    .where(and(lt(items.createdAt, cutoff), isNotNull(items.rawPayload)))
    .returning({ id: items.id });
  return cleared.length;
}
