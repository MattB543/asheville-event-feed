import { beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { events } from '@/lib/db/schema';
import { applyVerification } from './eventVerification';

const FULL = 'Pickers trade old-time tunes around the fire, and listeners are welcome all night.';

describe('writing a description verify found', () => {
  beforeEach(async () => {
    await db.execute(sql`TRUNCATE events CASCADE`);
  });

  /** The row after verify fills its description, for an event starting this many hours from now */
  async function fillDescription(hoursAway: number) {
    const [event] = await db
      .insert(events)
      .values({
        sourceId: 'jam',
        source: 'AVL_TODAY',
        title: 'Bluegrass Jam',
        startDate: new Date(Date.now() + hoursAway * 60 * 60 * 1000),
        url: 'https://example.com/jam',
        aiSummary: 'Live music.',
      })
      .returning();
    const outcome = await applyVerification(
      event,
      {
        eventId: event.id,
        eventTitle: event.title,
        action: 'update',
        reason: 'Filled the description',
        confidence: 1,
        updates: { description: FULL },
      },
      new Date()
    );
    expect(outcome.outcome).toBe('updated');
    return (await db.select().from(events).where(eq(events.id, event.id)))[0];
  }

  it('has the summary written again', async () => {
    expect(await fillDescription(48)).toMatchObject({ description: FULL, aiSummary: null });
  });

  it('keeps the old summary when the event starts before the AI would get to it', async () => {
    expect(await fillDescription(2)).toMatchObject({ description: FULL, aiSummary: 'Live music.' });
  });
});
