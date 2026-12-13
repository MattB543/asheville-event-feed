/**
 * AI-powered event deduplication using Claude.
 *
 * This is a final deduplication step that uses GPT to identify duplicates
 * that rule-based methods might miss, such as:
 * - Events with completely different titles but same content
 * - Events where organizer/venue naming varies significantly
 * - Subtle duplicates requiring semantic understanding
 */

import { claudeChatCompletion, isClaudeEnabled, parseJsonFromModel } from './provider-clients';
import { matchesDefaultFilter } from '../config/defaultFilters';
import { countSharedTitleWords } from '../utils/deduplication';
import { getVenueForEvent } from '../utils/venues';
import { getDateStringEastern } from '@/lib/utils/timezone';

/**
 * Event data structure for AI deduplication.
 */
export interface EventForAIDedup {
  id: string;
  title: string;
  description: string | null;
  organizer: string | null;
  location: string | null;
  startDate: Date;
  price: string | null;
  source: string;
}

/**
 * Result from AI duplicate detection.
 */
export interface AIDuplicateGroup {
  remove: string[]; // IDs to remove
  reason: string; // AI's explanation
}

/**
 * Result from processing a single day.
 */
export interface DayResult {
  date: string;
  eventCount: number;
  duplicatesFound: number;
  groups: AIDuplicateGroup[];
  tokensUsed: number;
  error?: string;
}

/**
 * Overall result from AI deduplication.
 */
export interface AIDeduplicationResult {
  success: boolean;
  daysProcessed: number;
  totalDuplicatesFound: number;
  idsToRemove: string[];
  totalTokensUsed: number;
  dayResults: DayResult[];
  errors: string[];
}

/**
 * System prompt for the AI deduplication task.
 */
const SYSTEM_PROMPT = `You identify duplicate event listings. Analyze events on the same day and return the numeric IDs of duplicates to REMOVE.

DUPLICATES are the same real-world event listed multiple times:
- Same event at same venue with different titles
- Same performer at same venue from different sources
- Titles that are variations of each other at same time/venue

NOT DUPLICATES:
- Different events at same venue (different times, 2+ hours apart)
- Similar events at different venues

When duplicates exist, REMOVE the one with:
- "Unknown" price (keep the one with known price)
- Less complete title/description
- Aggregator source (keep venue/primary source)

Be conservative - only flag clear duplicates.

Respond with ONLY valid JSON (no markdown):
{"duplicates":[{"remove":[1,2],"reason":"brief reason"}]}

If no duplicates: {"duplicates":[]}`;

/**
 * Format a single event for the AI prompt.
 * Uses a simple index instead of UUID for easier AI processing.
 */
function formatEventForPrompt(event: EventForAIDedup, index: number): string {
  const time = event.startDate.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/New_York',
  });

  // Truncate description to avoid excessive token usage
  let description = event.description || '';
  if (description.length > 300) {
    description = description.slice(0, 300) + '...';
  }

  return JSON.stringify({
    id: index,
    title: event.title,
    description: description || 'No description',
    organizer: event.organizer || 'Unknown',
    location: event.location || 'Unknown',
    time,
    price: event.price || 'Unknown',
    source: event.source,
  });
}

/**
 * Filter out spam events based on default filters.
 */
function filterSpamEvents(date: string, events: EventForAIDedup[]): EventForAIDedup[] {
  const filtered = events.filter((event) => {
    // Check title
    if (matchesDefaultFilter(event.title)) {
      return false;
    }
    // Check description
    if (event.description && matchesDefaultFilter(event.description)) {
      return false;
    }
    // Check organizer
    if (event.organizer && matchesDefaultFilter(event.organizer)) {
      return false;
    }
    return true;
  });

  const removedCount = events.length - filtered.length;
  if (removedCount > 0) {
    console.log(`[AI Dedup] ${date}: Filtered ${removedCount} spam event(s) from ${events.length}`);
  }

  return filtered;
}

/**
 * Group events by date (ignoring time).
 */
function groupEventsByDate(events: EventForAIDedup[]): Map<string, EventForAIDedup[]> {
  const grouped = new Map<string, EventForAIDedup[]>();

  for (const event of events) {
    // Use Eastern time date to match local event dates
    const dateKey = getDateStringEastern(event.startDate);

    const existing = grouped.get(dateKey) || [];
    existing.push(event);
    grouped.set(dateKey, existing);
  }

  return grouped;
}

/**
 * Parsed duplicate group with numeric indices (before mapping to UUIDs).
 */
interface ParsedDuplicateGroup {
  remove: number[];
  reason: string;
}

/**
 * Parse the AI response into duplicate groups with numeric indices.
 */
function parseAIResponse(response: string): ParsedDuplicateGroup[] {
  const parsed = parseJsonFromModel<{
    duplicates?: Array<{ remove?: number[]; reason?: string }>;
  }>(response);

  if (!parsed) {
    console.error('[AI Dedup] Failed to parse AI response');
    console.error('[AI Dedup] Raw response:', response);
    return [];
  }

  if (!parsed.duplicates || !Array.isArray(parsed.duplicates)) {
    console.warn('[AI Dedup] Invalid response format: missing duplicates array');
    return [];
  }

  // Validate each group (now expecting numeric IDs)
  const validGroups: ParsedDuplicateGroup[] = [];
  for (const group of parsed.duplicates) {
    if (
      Array.isArray(group.remove) &&
      group.remove.length > 0 &&
      group.remove.every((id: unknown) => typeof id === 'number') &&
      typeof group.reason === 'string'
    ) {
      validGroups.push({
        remove: group.remove,
        reason: group.reason,
      });
    } else {
      console.warn('[AI Dedup] Skipping invalid group:', group);
    }
  }

  return validGroups;
}

/**
 * Map numeric indices back to UUIDs and validate.
 */
function mapIndicesToUUIDs(
  groups: ParsedDuplicateGroup[],
  indexToId: Map<number, string>
): AIDuplicateGroup[] {
  const result: AIDuplicateGroup[] = [];

  for (const group of groups) {
    const mappedIds: string[] = [];
    const invalidIndices: number[] = [];

    for (const index of group.remove) {
      const uuid = indexToId.get(index);
      if (uuid) {
        mappedIds.push(uuid);
      } else {
        invalidIndices.push(index);
      }
    }

    if (invalidIndices.length > 0) {
      console.warn(`[AI Dedup] Invalid indices in group: ${invalidIndices.join(', ')}`);
    }

    if (mappedIds.length > 0) {
      result.push({
        remove: mappedIds,
        reason: group.reason,
      });
    }
  }

  return result;
}

/**
 * Would the rule-based dedup consider these two events the same listing?
 * Used to decide which posters belong to an AI-identified duplicate group -
 * the model names only the events to remove, never the one it kept.
 */
function looksLikeSameListing(a: EventForAIDedup, b: EventForAIDedup): boolean {
  const sharedTitleWords = countSharedTitleWords(a.title, b.title);
  if (sharedTitleWords >= 2) return true;

  // Venue alone is far too loose here: every act playing one room on one night
  // shares a venue, so it would tie a poster to unrelated shows and block their
  // legitimate merges. It only corroborates alongside some title overlap.
  if (sharedTitleWords < 1) return false;

  const venueA = getVenueForEvent(a.organizer, a.location, a.title);
  const venueB = getVenueForEvent(b.organizer, b.location, b.title);
  return Boolean(venueA) && venueA === venueB;
}

/**
 * Enforce the non-POSTER keeper invariant on the model's removal groups.
 *
 * `chooseEventToKeep` protects official listings during rule-based dedup, but
 * the AI path picks its own removals and has no such guard: it can drop a
 * venue's real listing (with its ticket URL and engagement counts) in favour of
 * a community poster. Where a group removes a non-POSTER event while keeping a
 * poster that looks like the same listing, the roles are swapped - the poster
 * is removed instead.
 *
 * Trade-off: if such a group also held a second official listing that was the
 * model's real keeper, that legitimate merge is skipped this run. Keeping a
 * duplicate is the recoverable direction; losing an official listing is not.
 */
export function enforceNonPosterKeeper(
  groups: AIDuplicateGroup[],
  dayEvents: EventForAIDedup[],
  date: string
): AIDuplicateGroup[] {
  const posters = dayEvents.filter((event) => event.source === 'POSTER');
  if (posters.length === 0) return groups;

  const eventById = new Map(dayEvents.map((event) => [event.id, event]));

  return groups.map((group) => {
    const removeSet = new Set(group.remove);
    const removedEvents = group.remove
      .map((id) => eventById.get(id))
      .filter((event): event is EventForAIDedup => event !== undefined);

    const officialRemovals = removedEvents.filter((event) => event.source !== 'POSTER');
    if (officialRemovals.length === 0) return group;

    const keptRelatedPosters = posters.filter(
      (poster) =>
        !removeSet.has(poster.id) &&
        officialRemovals.some((official) => looksLikeSameListing(poster, official))
    );
    if (keptRelatedPosters.length === 0) return group;

    const swapped = [
      ...removedEvents.filter((event) => event.source === 'POSTER').map((event) => event.id),
      ...keptRelatedPosters.map((poster) => poster.id),
    ];

    console.warn(
      `[AI Dedup] ${date}: keeper invariant applied - protecting ${officialRemovals
        .map((event) => `"${event.title}" (${event.source})`)
        .join(', ')}; removing ${keptRelatedPosters.length} poster row(s) instead`
    );

    return { remove: swapped, reason: `${group.reason} [poster keeper swapped]` };
  });
}

/**
 * Process a single day's events for duplicates.
 */
async function processDayEvents(date: string, events: EventForAIDedup[]): Promise<DayResult> {
  // Filter out spam events first
  const filteredEvents = filterSpamEvents(date, events);

  const result: DayResult = {
    date,
    eventCount: filteredEvents.length,
    duplicatesFound: 0,
    groups: [],
    tokensUsed: 0,
  };

  // Skip days with only 1 event (can't have duplicates)
  if (filteredEvents.length < 2) {
    return result;
  }

  // Create index-to-UUID mapping (1-indexed for human readability)
  const indexToId = new Map<number, string>();
  filteredEvents.forEach((event, i) => {
    indexToId.set(i + 1, event.id);
  });

  // Format events for prompt with indices
  const eventLines = filteredEvents
    .map((event, i) => formatEventForPrompt(event, i + 1))
    .join('\n');
  const userPrompt = `Here are ${filteredEvents.length} events on ${date}. Identify any duplicates:\n\n${eventLines}`;

  try {
    // Save input to file for debugging (if debugDir is set)
    const debugDir = process.env.AI_DEDUP_DEBUG_DIR;
    if (debugDir) {
      try {
        const fs = await import('fs/promises');
        const inputPath = `${debugDir}/input-${date}.txt`;
        await fs.writeFile(
          inputPath,
          `SYSTEM PROMPT:\n${SYSTEM_PROMPT}\n\nUSER PROMPT:\n${userPrompt}`,
          'utf-8'
        );
      } catch (fileErr) {
        console.warn(
          `[AI Dedup] Failed to write debug input for ${date}:`,
          fileErr instanceof Error ? fileErr.message : String(fileErr)
        );
      }
    }

    const aiCallStart = Date.now();
    const response = await claudeChatCompletion(SYSTEM_PROMPT, userPrompt, {
      maxTokens: 16000, // The cap counts thinking too
      jsonMode: true,
      // A wrong verdict removes a live event
      effort: 'medium',
    });

    if (!response) {
      const errMsg = `${date}: Claude API returned null (client not available)`;
      console.error(`[AI Dedup] ${errMsg}`);
      result.error = 'AI client not available';
      return result;
    }

    const aiCallDuration = ((Date.now() - aiCallStart) / 1000).toFixed(1);
    console.log(
      `[AI Dedup] ${date}: Claude API responded in ${aiCallDuration}s (${response.usage.totalTokens} tokens)`
    );

    // Save output to file for debugging (if debugDir is set)
    if (debugDir) {
      try {
        const fs = await import('fs/promises');
        const outputPath = `${debugDir}/output-${date}.txt`;
        await fs.writeFile(outputPath, response.content, 'utf-8');
      } catch (fileErr) {
        console.warn(
          `[AI Dedup] Failed to write debug output for ${date}:`,
          fileErr instanceof Error ? fileErr.message : String(fileErr)
        );
      }
    }

    result.tokensUsed = response.usage.totalTokens;

    // A declined or cut-off reply isn't "no duplicates that day": say so
    if (response.finishReason !== 'end_turn') {
      result.error = `Claude stopped early (${response.finishReason})`;
      console.error(`[AI Dedup] ${date}: ${result.error}`);
      return result;
    }

    // Nor is a reply that isn't the JSON asked for (parseAIResponse reads that as no groups)
    if (parseJsonFromModel(response.content, 'object') === null) {
      result.error = 'Claude reply was not valid JSON';
      console.error(`[AI Dedup] ${date}: ${result.error}`);
      return result;
    }

    // Parse response and map indices back to UUIDs
    const groups = parseAIResponse(response.content);
    const validGroups = enforceNonPosterKeeper(
      mapIndicesToUUIDs(groups, indexToId),
      filteredEvents,
      date
    );

    result.groups = validGroups;
    result.duplicatesFound = validGroups.reduce((sum, g) => sum + g.remove.length, 0);

    return result;
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(`[AI Dedup] Error processing ${date}: ${errorMessage}`);
    result.error = errorMessage;
    return result;
  }
}

/**
 * Run AI-powered deduplication on all events.
 *
 * @param events - All events to check for duplicates
 * @param options - Configuration options
 * @returns Result with IDs to remove and detailed logs
 */
export async function runAIDeduplication(
  events: EventForAIDedup[],
  options?: {
    maxDays?: number; // Max days to process (for testing)
    delayBetweenDays?: number; // Delay in ms between API calls
    verbose?: boolean; // Log progress
  }
): Promise<AIDeduplicationResult> {
  const verbose = options?.verbose ?? true;
  const delayMs = options?.delayBetweenDays ?? 500;
  const maxDays = options?.maxDays;

  const result: AIDeduplicationResult = {
    success: true,
    daysProcessed: 0,
    totalDuplicatesFound: 0,
    idsToRemove: [],
    totalTokensUsed: 0,
    dayResults: [],
    errors: [],
  };

  // Check if AI is available
  if (!isClaudeEnabled()) {
    result.success = false;
    const errMsg = 'Claude API not configured';
    console.error(`[AI Dedup] ${errMsg}`);
    result.errors.push(errMsg);
    return result;
  }

  // Group events by date
  const eventsByDate = groupEventsByDate(events);
  const dates = Array.from(eventsByDate.keys()).sort();
  // Only days with something to compare are worth an API call. Filtering up
  // front (rather than skipping inside the loop) makes maxDays mean "days
  // actually processed" and keeps the inter-day delay off the final day.
  const workDates = dates.filter((d) => (eventsByDate.get(d)?.length ?? 0) >= 2);
  const skippedDates = dates.length - workDates.length;

  // Always log: overall scope
  console.log(
    `[AI Dedup] Processing ${dates.length} dates (${skippedDates} skipped, <2 events) with ${events.length} total events`
  );

  // Process each date
  for (let i = 0; i < workDates.length; i++) {
    // Check max days limit
    if (maxDays && i >= maxDays) {
      console.log(`[AI Dedup] Reached max days limit (${maxDays})`);
      break;
    }

    const date = workDates[i];
    const dayEvents = eventsByDate.get(date)!;

    if (verbose) {
      console.log(`[AI Dedup] Processing ${date}: ${dayEvents.length} events`);
    }

    const dayResult = await processDayEvents(date, dayEvents);
    result.dayResults.push(dayResult);
    result.daysProcessed++;
    result.totalTokensUsed += dayResult.tokensUsed;

    if (dayResult.error) {
      const errMsg = `${date}: ${dayResult.error}`;
      console.error(`[AI Dedup] Error: ${errMsg}`);
      result.errors.push(errMsg);
    }

    if (dayResult.duplicatesFound > 0) {
      result.totalDuplicatesFound += dayResult.duplicatesFound;
      for (const group of dayResult.groups) {
        result.idsToRemove.push(...group.remove);
      }

      if (verbose) {
        for (const group of dayResult.groups) {
          for (const removeId of group.remove) {
            const ev = events.find((e) => e.id === removeId);
            console.log(`  - Remove: "${ev?.title}" (${ev?.source})`);
          }
          console.log(`    Reason: ${group.reason}`);
        }
      }
    }

    // Always log: per-date one-liner summary
    if (!dayResult.error) {
      console.log(
        `[AI Dedup] ${date}: ${dayResult.eventCount} events -> ${dayResult.duplicatesFound} duplicates (${dayResult.tokensUsed} tokens)`
      );
    }

    // Delay between API calls to avoid rate limiting (never after the last day)
    const isLastDay = i === workDates.length - 1 || (maxDays !== undefined && i + 1 >= maxDays);
    if (delayMs > 0 && !isLastDay) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  // Always log: final summary
  console.log(
    `[AI Dedup] Complete: ${result.daysProcessed} days processed, ${result.totalDuplicatesFound} duplicates found, ${result.totalTokensUsed} tokens used`
  );
  if (result.errors.length > 0) {
    console.warn(`[AI Dedup] Finished with ${result.errors.length} error(s)`);
  }

  return result;
}

/**
 * Check if AI deduplication is available.
 */
export function isAIDeduplicationAvailable(): boolean {
  return isClaudeEnabled();
}
