/**
 * Rewrite the AI summary and tags of upcoming events whose listing has no
 * description. Until 2026-12-23 the prompt asked for vivid detail either way, so
 * these were guessed from the title (a band called Breakfast for Dinner became
 * "classic breakfast dishes with wine"). The AI cron only fills empty summaries,
 * so the new prompt reaches existing rows only through this.
 *
 *   npx tsx scripts/ai/redo-bare-summaries.ts [--limit N] [--after <id>] [--apply]
 *
 * Dry run by default: prints old -> new. The AI writes the summaries either way, so a dry run
 * costs the same OpenRouter calls as --apply does. --apply writes them with a new embedding; an
 * event whose summary or embedding fails stays as it was. Events go soonest first, and the end
 * prints the --after that continues with the next batch. Scores stay (an event without one drops
 * out of the Top 30 until the cron gets to it), and the end prints the command that redoes them,
 * without the events the cron will score anyway and the recurring ones, whose score is fixed.
 */
import '../../lib/config/env';
import { parseArgs } from 'node:util';
import { and, asc, eq, gte, isNotNull, ne, sql } from 'drizzle-orm';
import { createEmbeddingText, generateEmbedding } from '../../lib/ai/embedding';
import { generateTagsAndSummary, replaceTags } from '../../lib/ai/tagAndSummarize';
import { recurringScore } from '../../lib/ai/recurringDetection';
import { db } from '../../lib/db';
import { liveEvent } from '../../lib/db/liveEvent';
import { noDescription, textUnchanged } from '../../lib/db/redoSummary';
import { events } from '../../lib/db/schema';

const CONCURRENCY = 5;

/** Returns the exit code. */
export async function main(args: string[]): Promise<number> {
  // Throws on an argument it doesn't know
  const { values } = parseArgs({
    args,
    options: {
      apply: { type: 'boolean', default: false },
      limit: { type: 'string', default: '1000' },
      after: { type: 'string' },
    },
  });
  const { apply, after } = values;
  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1) throw new Error('--limit takes a whole number');
  if (after) {
    const [found] = await db.select({ id: events.id }).from(events).where(eq(events.id, after));
    if (!found) throw new Error(`--after: no event ${after}`);
  }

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
      score: events.score,
      recurringType: events.recurringType,
    })
    .from(events)
    .where(
      and(
        gte(events.startDate, new Date()),
        liveEvent,
        noDescription,
        isNotNull(events.aiSummary),
        // Camp events' summaries come from the camp's own facts
        ne(events.source, 'CAMPS'),
        after
          ? sql`(${events.startDate}, ${events.id}) > (SELECT start_date, id FROM events WHERE id = ${after})`
          : undefined
      )
    )
    .orderBy(asc(events.startDate), asc(events.id))
    .limit(limit);

  console.log(
    `${rows.length} upcoming events have a summary but no description. ${apply ? 'APPLYING' : 'Dry run (add --apply to write; this costs the same AI calls)'}\n`
  );

  let written = 0;
  const toScore: string[] = [];
  let failed = 0;
  for (let i = 0; i < rows.length; i += CONCURRENCY) {
    await Promise.all(
      rows.slice(i, i + CONCURRENCY).map(async (event) => {
        const line = `${event.id.slice(0, 8)} ${event.source} | ${event.title.slice(0, 60)}`;
        const fail = (what: string) => {
          failed++;
          console.log(`${line}\n    FAILED (${what}), left as is`);
        };
        const result = await generateTagsAndSummary(event);
        if (!result.ok || !result.summary) return fail('summary');
        const tags = replaceTags(event.tags, result.tags);
        const change = `    was: ${event.aiSummary} [${event.tags?.join(', ') ?? ''}]\n    now: ${result.summary} [${tags.join(', ')}]`;
        if (!apply) {
          console.log(`${line}\n${change}`);
          return;
        }
        const embedding = await generateEmbedding(
          createEmbeddingText(event.title, result.summary, tags, event.organizer)
        );
        if (!embedding) return fail('embedding');
        const [updated] = await db
          .update(events)
          .set({ aiSummary: result.summary, tags, embedding })
          .where(textUnchanged(event))
          .returning({ id: events.id });
        if (!updated) {
          console.log(`${line}\n    changed meanwhile, left as is`);
          return;
        }
        written++;
        if (event.score !== null && !(await recurringScore(event))) {
          toScore.push(event.id.slice(0, 8));
        }
        console.log(`${line}\n${change}`);
      })
    );
  }

  console.log(`\n${rows.length} read, ${written} written, ${failed} failed.`);
  if (rows.length === limit) {
    console.log(`\nTo continue where this batch ended, add: --after ${rows[limit - 1].id}`);
  }
  if (toScore.length > 0) {
    console.log(
      `\nTo score them again:\nnpx tsx scripts/ai/rescore-events.ts ${toScore.join(' ')} --apply`
    );
  }
  return failed > 0 ? 1 : 0;
}

// Not when a test imports it
if (require.main === module) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
