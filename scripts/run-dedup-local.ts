/**
 * Run both rule-based and AI deduplication locally.
 * Usage: npx tsx scripts/run-dedup-local.ts
 */
import { requireLocalDatabase } from './requireLocalDatabase';
import 'dotenv/config';
import { db } from '../lib/db';
import { events } from '../lib/db/schema';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';

// Exclude rows already soft-deleted as duplicates, rows flagged to never auto-dedup, and rows an
// admin edited (this script writes directly, so it can't use lib/db/dedupWrites.ts's guards)
const dedupEligible = and(
  isNull(events.dedupedAt),
  isNull(events.deadAt),
  sql`${events.hidden} IS NOT TRUE`,
  or(isNull(events.dedupSkip), eq(events.dedupSkip, false)),
  sql`${events.editedFields} = '{}'::jsonb`
);
import { findDuplicates, getIdsToRemove, getFieldUpdates } from '../lib/utils/deduplication';
import {
  runAIDeduplication,
  isAIDeduplicationAvailable,
  type EventForAIDedup,
} from '../lib/ai/aiDeduplication';

async function main() {
  requireLocalDatabase();
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  Running Deduplication (Rule-Based + AI)');
  console.log('═══════════════════════════════════════════════════════════════\n');

  // Fetch all events
  const allEvents = await db
    .select({
      id: events.id,
      title: events.title,
      description: events.description,
      organizer: events.organizer,
      location: events.location,
      startDate: events.startDate,
      price: events.price,
      source: events.source,
      createdAt: events.createdAt,
      zip: events.zip,
      imageUrl: events.imageUrl,
      interestedCount: events.interestedCount,
      goingCount: events.goingCount,
    })
    .from(events)
    .where(dedupEligible);

  console.log(`Total dedup-eligible events in DB: ${allEvents.length}\n`);

  // ── Step 1: Rule-based dedup ──────────────────────────────────────────
  console.log('── Step 1: Rule-Based Deduplication ──────────────────────────\n');

  const duplicateGroups = findDuplicates(allEvents);
  const idsToRemove = getIdsToRemove(duplicateGroups);
  const fieldUpdates = getFieldUpdates(duplicateGroups);

  if (duplicateGroups.length === 0) {
    console.log('No rule-based duplicates found.\n');
  } else {
    console.log(
      `Found ${duplicateGroups.length} duplicate groups (${idsToRemove.length} events to remove):\n`
    );

    for (const group of duplicateGroups) {
      console.log(`  KEEP: "${group.keep.title}" (${group.keep.id.slice(0, 8)})`);
      for (const removed of group.remove) {
        console.log(
          `  REMOVE: "${removed.title}" (${removed.id.slice(0, 8)}) [method: ${group.method}]`
        );
      }
      if (group.fieldUpdates) {
        console.log(
          `  (will merge into kept event: ${Object.keys(group.fieldUpdates).join(', ')})`
        );
      }
      console.log('');
    }

    // Salvage the losers' data onto the winners first
    if (fieldUpdates.length > 0) {
      console.log(`Applying ${fieldUpdates.length} data merges...`);
      for (const update of fieldUpdates) {
        await db
          .update(events)
          .set(update.fields)
          .where(and(dedupEligible, eq(events.id, update.id)));
      }
    }

    // Soft-delete duplicates
    console.log(`Soft-deleting ${idsToRemove.length} duplicate events...`);
    await db
      .update(events)
      .set({ dedupedAt: new Date() })
      .where(and(dedupEligible, inArray(events.id, idsToRemove)));
    console.log('Done.\n');
  }

  // ── Step 2: AI dedup ──────────────────────────────────────────────────
  console.log('── Step 2: AI Deduplication ──────────────────────────────────\n');

  if (!isAIDeduplicationAvailable()) {
    console.log('OpenRouter API not configured, skipping AI dedup.\n');
  } else {
    // Re-fetch events after rule-based dedup
    const remainingEvents = await db
      .select({
        id: events.id,
        title: events.title,
        description: events.description,
        organizer: events.organizer,
        location: events.location,
        startDate: events.startDate,
        price: events.price,
        source: events.source,
      })
      .from(events)
      .where(
        and(
          dedupEligible,
          sql`${events.startDate} >= now() AND ${events.startDate} < now() + interval '30 days'`
        )
      );

    console.log(`Analyzing ${remainingEvents.length} remaining events...\n`);

    const eventsForAI: EventForAIDedup[] = remainingEvents.map((e) => ({
      id: e.id,
      title: e.title,
      description: e.description,
      organizer: e.organizer,
      location: e.location,
      startDate: e.startDate,
      price: e.price,
      source: e.source,
    }));

    const result = await runAIDeduplication(eventsForAI, {
      maxDays: 30,
      delayBetweenDays: 300,
      verbose: true,
    });

    if (result.errors.length && result.errors.length >= result.daysProcessed)
      throw new Error('Dedup failed on all dates');
    if (result.idsToRemove.length > 0) {
      console.log(`\nSoft-deleting ${result.idsToRemove.length} AI-detected duplicates...`);
      await db
        .update(events)
        .set({ dedupedAt: new Date() })
        .where(and(dedupEligible, inArray(events.id, result.idsToRemove)));
      console.log('Done.');
    } else {
      console.log('\nNo AI duplicates found.');
    }

    console.log(`\nAI Dedup Summary:`);
    console.log(`  Days processed: ${result.daysProcessed}`);
    console.log(`  Duplicates removed: ${result.idsToRemove.length}`);
    console.log(`  Tokens used: ${result.totalTokensUsed}`);
    if (result.errors.length > 0) {
      console.log(`  Errors: ${result.errors.join(', ')}`);
    }
  }

  console.log('\n═══════════════════════════════════════════════════════════════');
  console.log('  Deduplication complete');
  console.log('═══════════════════════════════════════════════════════════════');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Fatal error:', err);
    process.exit(1);
  });
