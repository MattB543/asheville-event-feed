import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { events, newsletterSettings } from '@/lib/db/schema';
import { asc, eq, or, like, lte, sql, isNull, and, isNotNull, inArray } from 'drizzle-orm';
import {
  generateTagsAndSummary,
  ONLINE_ALLOWED_SOURCES,
  replaceTags,
} from '@/lib/ai/tagAndSummarize';
import { generateEmbedding, createEmbeddingText } from '@/lib/ai/embedding';
import {
  buildMissingScoreUpdate,
  generateEventScore,
  ScoringUnavailableError,
} from '@/lib/ai/scoring';
import { recurringScore } from '@/lib/ai/recurringDetection';
import { findSimilarEvents } from '@/lib/db/similaritySearch';
import { env } from '@/lib/config/env';
import { isOpenRouterEnabled } from '@/lib/ai/provider-clients';
import { verifyAuthToken } from '@/lib/utils/auth';
import { invalidateEventsCache } from '@/lib/cache/invalidation';
import { startCronJob, completeCronJob, failCronJob } from '@/lib/cron/jobTracker';
import { queryTop30Events } from '@/lib/db/queries/events';
import { sendEmail } from '@/lib/notifications/postmark';
import { isPostmarkEnabled } from '@/lib/config/env';
import { createServiceClient } from '@/lib/supabase/service';
import {
  generateTop30LiveEmailHtml,
  generateTop30LiveEmailText,
  type Top30Event,
} from '@/lib/notifications/top30-email-templates';
import { areEquivalentTop30Events } from '@/lib/notifications/top30-notification-equivalence';
import {
  buildTop30NotificationTrackingKey,
  extractStoredTop30NotificationTrackingKeys,
  extractStoredTop30TrackedEventIds,
} from '@/lib/notifications/top30-notification-tracking';
import { encodeUnsubscribeToken } from '@/lib/notifications/unsubscribe-token';
import { listAuthUserContacts } from '@/lib/supabase/adminUsers';
import { chunk, formatDuration } from '@/lib/utils/cron';
import { liveEvent } from '@/lib/db/liveEvent';
import { textUnchanged } from '@/lib/db/redoSummary';
import { CAMPS_SOURCE } from '@/lib/utils/eventFilterMatch';

export const maxDuration = 800; // 13+ minutes (requires Fluid Compute)

// Backoff schedule for events whose tag/summary generation or scoring failed. Transient
// failures (rate limits, timeouts) come back quickly; content/validation
// failures are capped at a long wait rather than excluded forever, so an
// outage or misconfiguration can't permanently strand valid events.
const AI_TRANSIENT_BACKOFF_MS = [5 * 60 * 1000, 30 * 60 * 1000, 2 * 60 * 60 * 1000];
const AI_PERMANENT_BACKOFF_MS = [6 * 60 * 60 * 1000, 24 * 60 * 60 * 1000, 7 * 24 * 60 * 60 * 1000];

function nextAttemptDelayMs(reason: 'transient' | 'permanent', attempts: number): number {
  const schedule = reason === 'transient' ? AI_TRANSIENT_BACKOFF_MS : AI_PERMANENT_BACKOFF_MS;
  return schedule[Math.min(attempts - 1, schedule.length - 1)];
}

// Top 30 live notifications: batch changes by waiting out a per-subscriber cooldown
// before sending again. Unsent events stay untracked, so they roll up into the next
// eligible send instead of triggering back-to-back emails.
const TOP30_LIVE_COOLDOWN_MS = 12 * 60 * 60 * 1000;
// No sends outside 9 AM - 9 PM ET; pending events are deferred to the next window.
const TOP30_SEND_HOUR_START_ET = 9;
const TOP30_SEND_HOUR_END_ET = 21;

function isWithinTop30QuietHours(date: Date): boolean {
  const easternHour = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(date)
  );
  return easternHour < TOP30_SEND_HOUR_START_ET || easternHour >= TOP30_SEND_HOUR_END_ET;
}

// AI processing cron job
//
// This route handles AI tagging, summary generation, embeddings, scoring, and images.
// Scraping and upserts are handled by /api/cron/scrape
//
// Schedule: Every 6 hours at :10 (runs 10 minutes after the scrape job)
//
// Processing Flow:
// 1. Combined Pass: Generate tags + summary in one OpenRouter call
// 2. Embeddings Pass: Generate Gemini embeddings for events with summaries
// 3. Scoring Pass: Score events using similar events context (daily/weekly skip AI)
// 4. Images Pass: Set default fallback images
export async function GET(request: Request) {
  const authHeader = request.headers.get('authorization');
  if (!verifyAuthToken(authHeader, env.CRON_SECRET)) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  if (!isOpenRouterEnabled()) {
    return NextResponse.json(
      {
        success: false,
        error: 'OpenRouter API not enabled (OPENROUTER_API_KEY required)',
      },
      { status: 400 }
    );
  }

  const jobStartTime = Date.now();
  let runId: string | null = null;
  try {
    runId = await startCronJob('ai');
  } catch (trackerErr) {
    console.error(
      '[AI] Failed to start cron job tracker:',
      trackerErr instanceof Error ? trackerErr.message : String(trackerErr)
    );
  }

  // Stats tracking
  const stats = {
    combined: { duration: 0, success: 0, failed: 0, total: 0 },
    // Online-only events hidden this run: the only record of why they vanished
    hiddenOnline: [] as { id: string; title: string }[],
    embeddings: { duration: 0, success: 0, failed: 0, total: 0 },
    scoring: { duration: 0, success: 0, failed: 0, total: 0, skippedRecurring: 0 },
    images: { duration: 0, success: 0, failed: 0, total: 0 },
    top30Notifications: { duration: 0, sent: 0, skipped: 0, deferred: 0, newEvents: 0 },
  };
  // Set after each committed write that changes an event (not retry bookkeeping). The cache is
  // invalidated once, in `finally`, so a later failure can't skip it after earlier writes
  let eventsChanged = false;

  try {
    console.log('[AI] ════════════════════════════════════════════════');
    console.log('[AI] Starting AI processing job...');

    const now = new Date();
    const threeMonthsFromNow = new Date();
    threeMonthsFromNow.setMonth(threeMonthsFromNow.getMonth() + 3);

    // ═══════════════════════════════════════════════════════════════
    // 1. COMBINED PASS: Tags + Summary in one OpenRouter call
    // ═══════════════════════════════════════════════════════════════
    console.log('[AI] Finding events needing tags or summaries (next 3 months)...');
    const eventsNeedingProcessing = await db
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
        aiAttempts: events.aiAttempts,
        score: events.score,
      })
      .from(events)
      .where(
        and(
          or(
            sql`${events.tags} = '{}'::text[] OR ${events.tags} IS NULL`,
            isNull(events.aiSummary)
          ),
          sql`${events.startDate} >= ${now.toISOString()}`,
          sql`${events.startDate} <= ${threeMonthsFromNow.toISOString()}`,
          // Removed rows are never shown, so don't pay to enrich them
          liveEvent,
          // Respect the failure backoff: NULL means "never failed / due now"
          or(isNull(events.aiNextAttemptAt), lte(events.aiNextAttemptAt, now))
        )
      )
      // Deterministic order: fresh events before known repeat offenders, and
      // soonest-starting first within each group.
      .orderBy(asc(events.aiAttempts), asc(events.startDate))
      .limit(100); // Process max 100 per run

    stats.combined.total = eventsNeedingProcessing.length;
    console.log(`[AI] Found ${eventsNeedingProcessing.length} events needing tags/summaries`);

    if (eventsNeedingProcessing.length > 0) {
      const combinedStartTime = Date.now();
      const batches = chunk(eventsNeedingProcessing, 5);
      let batchIndex = 0;
      for (const batch of batches) {
        batchIndex++;
        console.log(
          `[AI] Combined batch ${batchIndex}/${batches.length} (${batch.length} events)...`
        );
        await Promise.all(
          batch.map(async (event) => {
            const attemptedAt = new Date();
            let failureCounted = false;

            // Record a failure: bump the counter and push the next attempt out.
            const recordFailure = async (
              reason: 'transient' | 'permanent',
              detail: string,
              extra?: { tags?: string[]; aiSummary?: string }
            ) => {
              const attempts = (event.aiAttempts ?? 0) + 1;
              const nextAttemptAt = new Date(
                attemptedAt.getTime() + nextAttemptDelayMs(reason, attempts)
              );
              if (!failureCounted) {
                stats.combined.failed++;
                failureCounted = true;
              }
              console.warn(
                `[AI] ${reason} failure for "${event.title.slice(0, 40)}..." (attempt ${attempts}): ${detail} - retrying after ${nextAttemptAt.toISOString()}`
              );
              await db
                .update(events)
                .set({
                  ...extra,
                  aiAttempts: attempts,
                  aiLastAttemptAt: attemptedAt,
                  aiNextAttemptAt: nextAttemptAt,
                })
                .where(textUnchanged(event));
              if (extra && Object.keys(extra).length > 0) eventsChanged = true;
            };

            try {
              // Check if we already have tags or summary
              const needsTags = !event.tags || event.tags.length === 0;
              const needsSummary = !event.aiSummary;

              // If we need either, generate both (combined call is more efficient)
              const result = await generateTagsAndSummary({
                title: event.title,
                description: event.description,
                location: event.location,
                organizer: event.organizer,
                startDate: event.startDate,
                source: event.source,
              });

              // Update with results (only update fields that were empty)
              const updateData: { tags?: string[]; aiSummary?: string } = {};
              // A scored event with no summary had it cleared to be written again (its first
              // description arrived), and its tags were guessed from the same bare listing.
              // Camps come with their own tags.
              const redoTags =
                needsSummary && event.score !== null && event.source !== CAMPS_SOURCE;
              if ((needsTags || redoTags) && result.tags.length > 0) {
                updateData.tags = replaceTags(event.tags, result.tags);
              }
              if (needsSummary && result.summary) {
                updateData.aiSummary = result.summary;
              }

              if (!result.ok) {
                // Persist whatever partial output we did get, but still count
                // the attempt so it backs off instead of retrying immediately.
                await recordFailure(result.reason, result.error, updateData);
                return;
              }

              // A partially-satisfied event (e.g. tags but no summary) would be
              // reselected instantly, so treat the shortfall as a failure while
              // keeping the part that worked.
              const stillMissing: string[] = [];
              if (needsTags && !updateData.tags) stillMissing.push('tags');
              if (needsSummary && !updateData.aiSummary) stillMissing.push('summary');

              if (stillMissing.length > 0) {
                await recordFailure(
                  'permanent',
                  `model returned no ${stillMissing.join(' or ')}`,
                  updateData
                );
                return;
              }

              // AVL GO lists in-person events only. An online-only event is
              // hidden everywhere (restore with hidden = false; it has tags by
              // then, so this pass won't judge it again).
              const hideAsOnline =
                result.onlineOnly && !ONLINE_ALLOWED_SOURCES.includes(event.source);

              const [written] = await db
                .update(events)
                .set({
                  ...updateData,
                  ...(hideAsOnline ? { hidden: true } : {}),
                  aiAttempts: 0,
                  aiLastAttemptAt: attemptedAt,
                  aiNextAttemptAt: null,
                })
                .where(textUnchanged(event))
                .returning({ id: events.id });
              if (!written) {
                console.log(`[AI] Changed meanwhile, left for the next run: "${event.title}"`);
                return;
              }
              eventsChanged = true;

              if (hideAsOnline) {
                stats.hiddenOnline.push({ id: event.id, title: event.title });
                console.log(`[AI] Hid online-only event ${event.id}: "${event.title}"`);
              }

              stats.combined.success++;
            } catch (err) {
              console.error(
                `[AI] Failed to process "${event.title.slice(0, 40)}...":`,
                err instanceof Error ? err.message : err
              );
              try {
                await recordFailure('transient', err instanceof Error ? err.message : String(err));
              } catch (bookkeepingErr) {
                console.error(
                  `[AI] Could not record failure for "${event.title.slice(0, 40)}...":`,
                  bookkeepingErr instanceof Error ? bookkeepingErr.message : bookkeepingErr
                );
              }
            }
          })
        );
        // Delay between batches
        await new Promise((r) => setTimeout(r, 1000));
      }
      stats.combined.duration = Date.now() - combinedStartTime;
      console.log(
        `[AI] Combined pass complete in ${formatDuration(stats.combined.duration)}: ${stats.combined.success}/${stats.combined.total} succeeded, ${stats.combined.failed} failed`
      );
    }

    // ═══════════════════════════════════════════════════════════════
    // 2. EMBEDDINGS PASS: Generate Gemini embeddings
    // ═══════════════════════════════════════════════════════════════
    console.log('[AI] Finding events needing embeddings (next 3 months)...');
    const eventsNeedingEmbeddings = await db
      .select({
        id: events.id,
        title: events.title,
        aiSummary: events.aiSummary,
        tags: events.tags,
        organizer: events.organizer,
      })
      .from(events)
      .where(
        and(
          isNotNull(events.aiSummary),
          isNull(events.embedding),
          sql`${events.startDate} >= ${now.toISOString()}`,
          sql`${events.startDate} <= ${threeMonthsFromNow.toISOString()}`,
          liveEvent
        )
      )
      .limit(100); // Process max 100 per run

    stats.embeddings.total = eventsNeedingEmbeddings.length;
    console.log(`[AI] Found ${eventsNeedingEmbeddings.length} events needing embeddings`);

    if (eventsNeedingEmbeddings.length > 0) {
      const embeddingStartTime = Date.now();
      for (const batch of chunk(eventsNeedingEmbeddings, 10)) {
        await Promise.all(
          batch.map(async (event) => {
            try {
              const text = createEmbeddingText(
                event.title,
                event.aiSummary!,
                event.tags,
                event.organizer
              );
              const embedding = await generateEmbedding(text);

              if (embedding) {
                await db
                  .update(events)
                  .set({ embedding })
                  // An admin or a scrape may have changed the event meanwhile
                  .where(
                    and(
                      eq(events.id, event.id),
                      eq(events.title, event.title),
                      eq(events.aiSummary, event.aiSummary!)
                    )
                  );
                eventsChanged = true;
                stats.embeddings.success++;
              } else {
                stats.embeddings.failed++;
                // generateEmbedding logs the specific reason (AI disabled, model unavailable, API error)
                console.warn(`[AI] Embedding returned null for "${event.title.slice(0, 40)}..."`);
              }
            } catch (err) {
              stats.embeddings.failed++;
              console.error(
                `[AI] Failed to generate embedding for "${event.title.slice(0, 40)}...":`,
                err instanceof Error ? err.message : err
              );
            }
          })
        );
        // Delay between batches
        await new Promise((r) => setTimeout(r, 500));
      }
      stats.embeddings.duration = Date.now() - embeddingStartTime;
      console.log(
        `[AI] Embedding pass complete in ${formatDuration(stats.embeddings.duration)}: ${stats.embeddings.success}/${stats.embeddings.total} succeeded, ${stats.embeddings.failed} failed`
      );
    }

    // ═══════════════════════════════════════════════════════════════
    // 3. SCORING PASS: Score events with similar events context
    // ═══════════════════════════════════════════════════════════════
    console.log('[AI] Finding events needing scores (next 3 months, with embeddings)...');
    const eventsNeedingScores = await db
      .select({
        id: events.id,
        title: events.title,
        description: events.description,
        location: events.location,
        organizer: events.organizer,
        tags: events.tags,
        aiSummary: events.aiSummary,
        startDate: events.startDate,
        price: events.price,
        recurringType: events.recurringType,
        score: events.score,
        aiAttempts: events.aiAttempts,
        scoreRarity: events.scoreRarity,
        scoreUnique: events.scoreUnique,
        scoreMagnitude: events.scoreMagnitude,
        scoreReason: events.scoreReason,
        scoreAshevilleWeird: events.scoreAshevilleWeird,
        scoreSocial: events.scoreSocial,
      })
      .from(events)
      .where(
        and(
          or(
            isNull(events.score),
            isNull(events.scoreRarity),
            isNull(events.scoreUnique),
            isNull(events.scoreMagnitude),
            isNull(events.scoreReason),
            isNull(events.scoreAshevilleWeird),
            isNull(events.scoreSocial)
          ),
          isNotNull(events.embedding),
          isNotNull(events.aiSummary),
          sql`${events.startDate} >= ${now.toISOString()}`,
          sql`${events.startDate} <= ${threeMonthsFromNow.toISOString()}`,
          liveEvent,
          // Scoring runs downstream of summaries and shares the per-event retry
          // clock. A run of repeatedly rejected events must not monopolize the batch.
          or(isNull(events.aiNextAttemptAt), lte(events.aiNextAttemptAt, now))
        )
      )
      .orderBy(asc(events.aiAttempts), asc(events.startDate), asc(events.id))
      .limit(50); // Smaller batch - scoring uses more context

    stats.scoring.total = eventsNeedingScores.length;
    console.log(`[AI] Found ${eventsNeedingScores.length} events needing scores`);

    if (eventsNeedingScores.length > 0) {
      const scoringStartTime = Date.now();

      for (const event of eventsNeedingScores) {
        const unchanged = and(
          textUnchanged(event),
          eq(events.aiAttempts, event.aiAttempts),
          sql`${events.recurringType} IS NOT DISTINCT FROM ${event.recurringType}::text`
        );
        try {
          // Daily and weekly events get a fixed score
          const fixedScore = await recurringScore(event);
          if (fixedScore) {
            const updateData = buildMissingScoreUpdate(event, fixedScore);
            if (Object.keys(updateData).length > 0) {
              await db
                .update(events)
                .set({ ...updateData, aiAttempts: 0, aiNextAttemptAt: null })
                .where(unchanged);
              eventsChanged = true;
            }

            stats.scoring.skippedRecurring++;
            console.log(
              `[AI] Auto-scored recurring: "${event.title.slice(0, 40)}..." = ${fixedScore.score}/30 (${fixedScore.reason})`
            );
            continue;
          }

          // Get similar events for context
          const similarEvents = await findSimilarEvents(event.id, {
            limit: 20,
            minSimilarity: 0.4,
            futureOnly: true,
            orderBy: 'similarity',
          });

          // Generate AI score
          const scoreResult = await generateEventScore(
            {
              id: event.id,
              title: event.title,
              description: event.description,
              location: event.location,
              organizer: event.organizer,
              tags: event.tags,
              aiSummary: event.aiSummary,
              startDate: event.startDate,
              price: event.price,
            },
            similarEvents.map((e) => ({
              title: e.title,
              location: e.location,
              organizer: e.organizer,
              startDate: e.startDate,
              similarity: e.similarity,
            }))
          );

          if (scoreResult) {
            const updateData = buildMissingScoreUpdate(event, scoreResult);
            if (Object.keys(updateData).length > 0) {
              await db
                .update(events)
                .set({ ...updateData, aiAttempts: 0, aiNextAttemptAt: null })
                .where(unchanged);
              eventsChanged = true;
            }

            stats.scoring.success++;
            console.log(
              `[AI] Scored "${event.title.slice(0, 30)}...": ${scoreResult.score}/30 (R:${scoreResult.rarity} U:${scoreResult.unique} M:${scoreResult.magnitude} AW:${scoreResult.ashevilleWeird} S:${scoreResult.social}) [${similarEvents.length} similar]`
            );
          } else {
            await new Promise((r) => setTimeout(r, 500));
            throw new Error('No score returned');
          }

          // Delay between scoring calls (more expensive)
          await new Promise((r) => setTimeout(r, 500));
        } catch (err) {
          stats.scoring.failed++;
          const attempts = event.aiAttempts + 1;
          const delay = nextAttemptDelayMs(attempts === 1 ? 'transient' : 'permanent', attempts);
          await db
            .update(events)
            .set({
              aiAttempts: attempts,
              aiLastAttemptAt: new Date(),
              aiNextAttemptAt: new Date(Date.now() + delay),
            })
            .where(unchanged);
          if (err instanceof ScoringUnavailableError) {
            // OpenRouter couldn't be reached. A fallback score is permanent, so these events stay
            // unscored for the next run, and this run stops asking.
            console.error(`[AI] Scoring stopped, OpenRouter unavailable: ${err.message}`);
            break;
          }
          console.error(
            '[AI] Scoring failed. Leaving event eligible for retry.',
            err instanceof Error ? err.message : err
          );
        }
      }

      stats.scoring.duration = Date.now() - scoringStartTime;
      console.log(
        `[AI] Scoring complete in ${formatDuration(stats.scoring.duration)}: ${stats.scoring.success}/${stats.scoring.total} succeeded, ${stats.scoring.skippedRecurring} recurring skipped`
      );
    }

    // ═══════════════════════════════════════════════════════════════
    // 4. TOP 30 LIVE NOTIFICATIONS: Email users when new events enter top 30
    // ═══════════════════════════════════════════════════════════════
    // Run whenever Postmark is enabled (not only when this run scored something):
    // a prior run may have deferred pending events due to cooldown/quiet hours, and
    // they must still go out even if no new scoring happened this run.
    if (isPostmarkEnabled()) {
      console.log('[AI] Checking for top 30 live notification subscribers...');
      const top30NotifStartTime = Date.now();

      try {
        // Get current top 30 events (use overall category for live notifications)
        const top30Result = await queryTop30Events();
        const currentTop30 = top30Result.overall;
        console.log(`[AI] Top 30 query returned ${currentTop30.length} events`);

        // Get all future event IDs for cleanup (events that have passed can be removed from tracking)
        const now = new Date();
        const nowIso = now.toISOString();
        const futureEventIds = await db
          .select({ id: events.id })
          .from(events)
          .where(sql`${events.startDate} >= ${nowIso}`);
        const futureEventIdSet = new Set(futureEventIds.map((e) => e.id));

        // Get users with live subscription
        const liveSubscribers = await db
          .select({
            userId: newsletterSettings.userId,
            top30LastEventIds: newsletterSettings.top30LastEventIds,
            top30LastNotifiedAt: newsletterSettings.top30LastNotifiedAt,
          })
          .from(newsletterSettings)
          .where(eq(newsletterSettings.top30Subscription, 'live'));

        if (liveSubscribers.length > 0) {
          console.log(`[AI] Found ${liveSubscribers.length} live top 30 subscribers`);

          const trackedIds = Array.from(
            new Set(
              liveSubscribers.flatMap((subscriber) =>
                extractStoredTop30TrackedEventIds(subscriber.top30LastEventIds || []).filter((id) =>
                  futureEventIdSet.has(id)
                )
              )
            )
          );

          const trackedEvents =
            trackedIds.length > 0
              ? await db
                  .select({
                    id: events.id,
                    title: events.title,
                    startDate: events.startDate,
                    location: events.location,
                    organizer: events.organizer,
                  })
                  .from(events)
                  .where(inArray(events.id, trackedIds))
              : [];

          const trackedEventById = new Map(trackedEvents.map((event) => [event.id, event]));

          // Get user emails from Supabase (paged - a single 1000-row page
          // silently drops every subscriber past the first page)
          const supabase = createServiceClient();
          const {
            contacts: userEmailMap,
            totalUsers,
            error: authError,
          } = await listAuthUserContacts(supabase);

          if (authError) {
            console.error('[AI] Failed to fetch auth users:', authError);
          } else {
            console.log(`[AI] Fetched ${totalUsers} auth users (${userEmailMap.size} with emails)`);

            const appUrl = env.NEXT_PUBLIC_APP_URL;
            const inQuietHours = isWithinTop30QuietHours(new Date());

            for (const subscriber of liveSubscribers) {
              const userInfo = userEmailMap.get(subscriber.userId);
              if (!userInfo) {
                stats.top30Notifications.skipped++;
                console.log(
                  `[AI] Skipped subscriber ${subscriber.userId.slice(0, 8)}... - no email found`
                );
                continue;
              }

              // Find new events (in current top 30 but not in the user's tracking history).
              // Event UUIDs are not durable enough on their own because dedup/cleanup can
              // replace a row with a different UUID for the same real-world event.
              const existingTrackingEntries = subscriber.top30LastEventIds || [];
              const storedTrackedEventIds =
                extractStoredTop30TrackedEventIds(existingTrackingEntries);
              const storedTrackingKeys = new Set(
                extractStoredTop30NotificationTrackingKeys(existingTrackingEntries)
              );
              const notifiedIds = new Set(storedTrackedEventIds);
              const existingValidIds = storedTrackedEventIds.filter((id) =>
                futureEventIdSet.has(id)
              );
              const previouslyNotifiedEvents = existingValidIds
                .map((id) => trackedEventById.get(id))
                .filter((event): event is NonNullable<typeof event> => Boolean(event));
              const derivedTrackingKeys = new Set(
                previouslyNotifiedEvents.map((event) => buildTop30NotificationTrackingKey(event))
              );
              const allTrackingKeys = new Set([...storedTrackingKeys, ...derivedTrackingKeys]);
              const missingDerivedKeys = Array.from(derivedTrackingKeys).filter(
                (key) => !storedTrackingKeys.has(key)
              );

              const newEvents: Top30Event[] = currentTop30
                .filter((event) => {
                  if (notifiedIds.has(event.id)) {
                    return false;
                  }

                  if (allTrackingKeys.has(buildTop30NotificationTrackingKey(event))) {
                    return false;
                  }

                  return !previouslyNotifiedEvents.some((previousEvent) =>
                    areEquivalentTop30Events(event, previousEvent)
                  );
                })
                .map((event) => ({
                  id: event.id,
                  title: event.title,
                  startDate: event.startDate,
                  timeUnknown: event.timeUnknown,
                  location: event.location,
                  organizer: event.organizer,
                  price: event.price,
                  imageUrl: event.imageUrl,
                  tags: event.tags,
                  url: event.url,
                  aiSummary: event.aiSummary,
                  score: event.score,
                }));

              if (newEvents.length > stats.top30Notifications.newEvents) {
                stats.top30Notifications.newEvents = newEvents.length;
              }

              // Defer (rather than send) when the subscriber was emailed recently or we're in
              // quiet hours. Pending events stay untracked, so they batch into the next send.
              // Intentional trade-off: a deferred event that drops back out of the Top 30
              // before the next eligible run is never emailed (it's no longer in the Top 30).
              const inCooldown =
                subscriber.top30LastNotifiedAt != null &&
                Date.now() - subscriber.top30LastNotifiedAt.getTime() < TOP30_LIVE_COOLDOWN_MS;
              const deferSend = newEvents.length > 0 && (inCooldown || inQuietHours);

              if (newEvents.length === 0 || deferSend) {
                // Backfill durable tracking keys even when nothing is newly emailed so the next
                // row replacement does not re-trigger a notification for the same event.
                if (missingDerivedKeys.length > 0) {
                  const updatedTrackingEntries = Array.from(
                    new Set([...existingValidIds, ...storedTrackingKeys, ...missingDerivedKeys])
                  );
                  await db
                    .update(newsletterSettings)
                    .set({
                      top30LastEventIds: updatedTrackingEntries,
                      updatedAt: new Date(),
                    })
                    .where(eq(newsletterSettings.userId, subscriber.userId));

                  console.log(
                    `[AI] Backfilled ${missingDerivedKeys.length} top 30 tracking key(s) for ${userInfo.email}`
                  );
                }

                if (deferSend) {
                  stats.top30Notifications.deferred++;
                  console.log(
                    `[AI] Deferred ${userInfo.email} - ${newEvents.length} pending event(s) (${inCooldown ? 'cooldown' : 'quiet hours'})`
                  );
                } else {
                  stats.top30Notifications.skipped++;
                  console.log(
                    `[AI] Skipped ${userInfo.email} - no new events (${storedTrackedEventIds.length} tracked IDs, ${allTrackingKeys.size} durable keys)`
                  );
                }
                continue;
              }

              const newEventIds = newEvents.map((event) => event.id);
              const newTrackingKeys = newEvents.map((event) =>
                buildTop30NotificationTrackingKey(event)
              );

              const unsubscribeUrl = `${appUrl}/api/top30/unsubscribe?token=${encodeUnsubscribeToken(subscriber.userId)}`;

              const htmlBody = generateTop30LiveEmailHtml({
                recipientName: userInfo.name,
                newEvents,
                unsubscribeUrl,
              });

              const textBody = generateTop30LiveEmailText({
                recipientName: userInfo.name,
                newEvents,
                unsubscribeUrl,
              });

              const subject =
                newEvents.length === 1
                  ? "New event in Asheville's Top 30!"
                  : `${newEvents.length} new events in Asheville's Top 30!`;

              try {
                const sent = await sendEmail({
                  to: userInfo.email,
                  subject,
                  htmlBody,
                  textBody,
                });

                if (sent) {
                  stats.top30Notifications.sent++;
                  console.log(
                    `[AI] Sent top 30 notification to ${userInfo.email}: ${newEvents.length} new events`
                  );

                  // Append current event IDs plus durable tracking keys.
                  // UUIDs are still useful for cross-checking current rows, while the keys prevent
                  // duplicate emails when a later scrape/dedup cycle recreates the row.
                  const updatedTrackingEntries = Array.from(
                    new Set([
                      ...existingValidIds,
                      ...storedTrackingKeys,
                      ...missingDerivedKeys,
                      ...newEventIds,
                      ...newTrackingKeys,
                    ])
                  );
                  try {
                    await db
                      .update(newsletterSettings)
                      .set({
                        top30LastEventIds: updatedTrackingEntries,
                        top30LastNotifiedAt: new Date(),
                        updatedAt: new Date(),
                      })
                      .where(eq(newsletterSettings.userId, subscriber.userId));
                  } catch (trackingError) {
                    console.error(
                      `[AI] Sent top 30 notification to ${userInfo.email}, but failed to persist tracking. Retrying once...`,
                      trackingError
                    );
                    await new Promise((r) => setTimeout(r, 250));
                    await db
                      .update(newsletterSettings)
                      .set({
                        top30LastEventIds: updatedTrackingEntries,
                        top30LastNotifiedAt: new Date(),
                        updatedAt: new Date(),
                      })
                      .where(eq(newsletterSettings.userId, subscriber.userId));
                  }
                } else {
                  stats.top30Notifications.skipped++;
                }
              } catch (emailError) {
                console.error(
                  `[AI] Failed to send top 30 notification to ${userInfo.email}:`,
                  emailError
                );
                stats.top30Notifications.skipped++;
              }

              // Small delay between emails
              await new Promise((r) => setTimeout(r, 100));
            }
          }
        } else {
          console.log('[AI] No live top 30 subscribers found');
        }
      } catch (top30Error) {
        console.error('[AI] Error in top 30 notifications:', top30Error);
      }

      stats.top30Notifications.duration = Date.now() - top30NotifStartTime;
      console.log(
        `[AI] Top 30 notifications complete in ${formatDuration(stats.top30Notifications.duration)}: ${stats.top30Notifications.sent} sent, ${stats.top30Notifications.deferred} deferred, ${stats.top30Notifications.skipped} skipped`
      );
    }

    // ═══════════════════════════════════════════════════════════════
    // 5. IMAGES PASS: Set default fallback images
    // ═══════════════════════════════════════════════════════════════
    console.log('[AI] Finding events needing images...');
    const eventsNeedingImages = await db
      .select({
        id: events.id,
        title: events.title,
      })
      .from(events)
      .where(
        or(
          isNull(events.imageUrl),
          eq(events.imageUrl, ''),
          like(events.imageUrl, '%/images/fallbacks/%'),
          like(events.imageUrl, '%group-cover%'),
          like(events.imageUrl, '%default_photo%')
        )
      )
      .limit(500); // Process more since we're just setting a static URL

    stats.images.total = eventsNeedingImages.length;
    console.log(`[AI] Found ${eventsNeedingImages.length} events needing images`);

    // Set default fallback image for all events without images
    if (eventsNeedingImages.length > 0) {
      const imageStartTime = Date.now();
      const DEFAULT_IMAGE = '/asheville-default.jpg';

      try {
        // Batch update all events without images
        const ids = eventsNeedingImages.map((e) => e.id);
        await db.update(events).set({ imageUrl: DEFAULT_IMAGE }).where(inArray(events.id, ids));
        eventsChanged = true;

        stats.images.success = eventsNeedingImages.length;
        stats.images.duration = Date.now() - imageStartTime;
        console.log(
          `[AI] Set default image for ${stats.images.success} events in ${formatDuration(stats.images.duration)}`
        );
      } catch (imageErr) {
        stats.images.failed = eventsNeedingImages.length;
        stats.images.duration = Date.now() - imageStartTime;
        console.error(
          `[AI] Failed to set default images for ${eventsNeedingImages.length} events:`,
          imageErr instanceof Error ? imageErr.message : imageErr
        );
      }
    }

    // ═══════════════════════════════════════════════════════════════
    // Final Summary
    // ═══════════════════════════════════════════════════════════════
    const totalDuration = Date.now() - jobStartTime;
    console.log('[AI] ────────────────────────────────────────────────');
    console.log(`[AI] JOB COMPLETE in ${formatDuration(totalDuration)}`);
    console.log('[AI] ────────────────────────────────────────────────');
    console.log(
      `[AI] Combined (tags+summary): ${stats.combined.success}/${stats.combined.total} in ${formatDuration(stats.combined.duration)}`
    );
    console.log(
      `[AI] Embeddings: ${stats.embeddings.success}/${stats.embeddings.total} in ${formatDuration(stats.embeddings.duration)}`
    );
    console.log(
      `[AI] Scoring: ${stats.scoring.success}/${stats.scoring.total} (${stats.scoring.skippedRecurring} recurring) in ${formatDuration(stats.scoring.duration)}`
    );
    console.log(
      `[AI] Top 30 Notifications: ${stats.top30Notifications.sent} sent, ${stats.top30Notifications.deferred} deferred, ${stats.top30Notifications.skipped} skipped in ${formatDuration(stats.top30Notifications.duration)}`
    );
    console.log(
      `[AI] Images: ${stats.images.success}/${stats.images.total} in ${formatDuration(stats.images.duration)}`
    );
    console.log('[AI] ════════════════════════════════════════════════');

    const result = {
      combined: {
        total: stats.combined.total,
        success: stats.combined.success,
        failed: stats.combined.failed,
      },
      hiddenOnline: stats.hiddenOnline,
      embeddings: {
        total: stats.embeddings.total,
        success: stats.embeddings.success,
        failed: stats.embeddings.failed,
      },
      scoring: {
        total: stats.scoring.total,
        success: stats.scoring.success,
        failed: stats.scoring.failed,
        skippedRecurring: stats.scoring.skippedRecurring,
      },
      top30Notifications: {
        sent: stats.top30Notifications.sent,
        skipped: stats.top30Notifications.skipped,
        deferred: stats.top30Notifications.deferred,
        newEvents: stats.top30Notifications.newEvents,
      },
      images: {
        total: stats.images.total,
        success: stats.images.success,
        failed: stats.images.failed,
      },
    };

    const scoringOffline = stats.scoring.failed && !stats.scoring.success;
    const noProgress =
      (stats.combined.failed || stats.embeddings.failed) &&
      !stats.combined.success &&
      !stats.embeddings.success &&
      !stats.scoring.success &&
      !stats.scoring.skippedRecurring;
    if (scoringOffline || noProgress) {
      const message = scoringOffline
        ? 'All attempted AI scores failed'
        : 'All attempted AI enrichment failed';
      await failCronJob(runId, new Error(message), result);
      return NextResponse.json({ success: false, error: message }, { status: 500 });
    }
    try {
      await completeCronJob(runId, result);
      console.log(`[AI] Cron job tracker updated (runId=${runId})`);
    } catch (trackerErr) {
      console.error(
        `[AI] Failed to update cron job tracker (runId=${runId}):`,
        trackerErr instanceof Error ? trackerErr.message : trackerErr
      );
    }

    return NextResponse.json({
      success: true,
      duration: totalDuration,
      stats: result,
    });
  } catch (error) {
    const totalDuration = Date.now() - jobStartTime;
    console.error('[AI] ════════════════════════════════════════════════');
    console.error(`[AI] JOB FAILED after ${formatDuration(totalDuration)}`);
    console.error('[AI] Error:', error);
    console.error('[AI] ════════════════════════════════════════════════');

    await failCronJob(runId, error);

    return NextResponse.json(
      { success: false, error: String(error), duration: totalDuration },
      { status: 500 }
    );
  } finally {
    // Invalidate cache so home page shows updated events. Most runs change nothing, and each
    // invalidation regenerates the cached event pages
    if (eventsChanged) invalidateEventsCache();
    else console.log('[AI] No events changed, skipping cache invalidation');
  }
}
