/**
 * Rewrite the AI summary and tags of upcoming events whose listing has no
 * description. Until 2026-12-23 the prompt asked for vivid detail either way, so
 * these were guessed from the title (a band called Breakfast for Dinner became
 * "classic breakfast dishes with wine"). The AI cron only fills empty summaries,
 * so the new prompt reaches existing rows only through this.
 *
 *   npx tsx scripts/ai/redo-bare-summaries.ts [--limit N] [--apply]
 *
 * Dry run by default: prints old -> new. --apply writes them with a new embedding. Scores
 * stay (an event without one drops out of the Top 30 until the cron gets to it), and the
 * end prints the command that redoes those that change.
 */
import '../../lib/config/env';
import { and, asc, eq, gte, isNotNull, ne, sql } from 'drizzle-orm';
import { createEmbeddingText, generateEmbedding } from '../../lib/ai/embedding';
import { generateTagsAndSummary } from '../../lib/ai/tagAndSummarize';
import { db } from '../../lib/db';
import { liveEvent } from '../../lib/db/liveEvent';
import { events } from '../../lib/db/schema';

const CONCURRENCY = 5;

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const limitAt = args.indexOf('--limit');
  const limit = limitAt === -1 ? 1000 : Number(args[limitAt + 1]);
  if (!Number.isInteger(limit) || limit < 1) {
    console.error('Usage: npx tsx scripts/ai/redo-bare-summaries.ts [--limit N] [--apply]');
    process.exit(1);
  }

  const noDescription = sql`NULLIF(trim(${events.description}), '') IS NULL`;
  const rows = await db
    .select({
      id: events.id,
      source: events.source,
      title: events.title,
      description: events.description,
      location: events.location,
      organizer: events.organizer,
      startDate: events.startDate,
      tags: events.tags,
      aiSummary: events.aiSummary,
    })
    .from(events)
    .where(
      and(
        gte(events.startDate, new Date()),
        liveEvent,
        noDescription,
        isNotNull(events.aiSummary),
        // Camp events' summaries come from the camp's own facts
        ne(events.source, 'CAMPS')
      )
    )
    .orderBy(asc(events.startDate))
    .limit(limit);

  console.log(
    `${rows.length} upcoming events have a summary but no description. ${apply ? 'APPLYING' : 'Dry run (add --apply to write)'}\n`
  );

  const written: string[] = [];
  let failed = 0;
  for (let i = 0; i < rows.length; i += CONCURRENCY) {
    await Promise.all(
      rows.slice(i, i + CONCURRENCY).map(async (event) => {
        const result = await generateTagsAndSummary(event);
        if (!result.ok || !result.summary) {
          failed++;
          console.log(`${event.id.slice(0, 8)} FAILED, left as is | ${event.title.slice(0, 60)}`);
          return;
        }
        console.log(
          `${event.id.slice(0, 8)} ${event.source} | ${event.title.slice(0, 60)}\n    was: ${event.aiSummary} [${event.tags?.join(', ') ?? ''}]\n    now: ${result.summary} [${result.tags.join(', ')}]`
        );
        if (!apply) return;
        const tags = result.tags.length > 0 ? result.tags : event.tags;
        const updated = await db
          .update(events)
          .set({
            aiSummary: result.summary,
            tags,
            // Null when Gemini fails, and the AI cron makes it
            embedding: await generateEmbedding(
              createEmbeddingText(event.title, result.summary, tags, event.organizer)
            ),
          })
          // A scrape may have changed the row since it was read
          .where(and(eq(events.id, event.id), eq(events.title, event.title), noDescription))
          .returning({ id: events.id });
        written.push(...updated.map((row) => row.id.slice(0, 8)));
      })
    );
  }

  console.log(`\n${rows.length} read, ${written.length} written, ${failed} failed.`);
  if (written.length > 0) {
    console.log(
      `\nTo score them again:\nnpx tsx scripts/ai/rescore-events.ts ${written.join(' ')} --apply`
    );
  }
  process.exit(failed > 0 ? 1 : 0);
}

void main();
