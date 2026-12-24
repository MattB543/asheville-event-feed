/**
 * Combined AI-powered event tagging and summary generation using Claude.
 *
 * Generates both tags (official + custom) and a structured 1-2 sentence summary
 * in a single API call for efficiency.
 */

import { AnthropicError } from '@anthropic-ai/sdk';
import {
  claudeChatCompletion,
  isClaudeEnabled,
  parseJsonFromModel,
  shouldRetryModelError,
} from './provider-clients';
import { normalizeTagFromAI, tryExtractOfficialTag } from '@/lib/utils/formatTag';
import { ALL_KNOWN_TAGS, TAG_CATEGORIES, TAG_GUIDANCE } from '@/lib/config/tagCategories';
import { HOLIDAYS } from '@/lib/holidays/config';

export interface EventData {
  title: string;
  description?: string | null;
  location?: string | null;
  organizer?: string | null;
  startDate: Date;
  /** Which scraper it came from: often the only clue to what a bare title is */
  source?: string | null;
}

export interface TagAndSummaryResult {
  tags: string[];
  summary: string | null;
  /** The event happens entirely online (Zoom, webinar). AVL GO lists in-person events only. */
  onlineOnly: boolean;
}

/**
 * Why a tag/summary generation attempt produced nothing usable.
 * - `transient`: worth retrying soon (rate limit, timeout, upstream 5xx, no response)
 * - `permanent`: retrying immediately won't help (not configured, unparsable or
 *   empty model output, content filtered)
 */
export type TagAndSummaryFailureReason = 'transient' | 'permanent';

/**
 * Result of an attempt. `tags`/`summary` are always present (empty on failure)
 * so existing callers that only read the content keep working; the cron uses
 * `ok`/`reason` to decide between recording success and scheduling a retry.
 */
export type TagAndSummaryOutcome =
  | ({ ok: true } & TagAndSummaryResult)
  | ({
      ok: false;
      reason: TagAndSummaryFailureReason;
      error: string;
    } & TagAndSummaryResult);

/**
 * Sources whose online-only events stay listed: remote public meetings are
 * civic information, and their scrapers already label them "Remote meeting".
 * Everything else that is online-only is hidden (`hidden`; restore with
 * hidden = false).
 */
export const ONLINE_ALLOWED_SOURCES: readonly string[] = ['CITY_OF_ASHEVILLE', 'BUNCOMBE_COUNTY'];

const EMPTY_RESULT: TagAndSummaryResult = { tags: [], summary: null, onlineOnly: false };

function failure(
  reason: TagAndSummaryFailureReason,
  error: string
): TagAndSummaryOutcome & { ok: false } {
  return { ok: false, reason, error, ...EMPTY_RESULT };
}

/** Classify a Claude/network error as worth retrying soon or not. */
function classifyError(error: unknown): TagAndSummaryFailureReason {
  // An error Claude sends partway through a stream ("Overloaded") has no status and no code in
  // its message, and neither does a dropped connection or a stream that ends early: all are
  // worth another try soon.
  if (error instanceof AnthropicError) {
    return shouldRetryModelError(error) ? 'transient' : 'permanent';
  }
  const message = error instanceof Error ? error.message : String(error);
  return /429|408|409|5\d\d|timeout|timed out|ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|rate limit/i.test(
    message
  )
    ? 'transient'
    : 'permanent';
}

interface TagAndSummaryAIResponse {
  official?: unknown;
  custom?: unknown;
  summary?: string;
  onlineOnly?: unknown;
}

// All allowed official tags - AI must ONLY use tags from this list.
// Single-sourced from the UI's tag categories so the two can't drift apart.
const ALLOWED_TAGS: readonly string[] = ALL_KNOWN_TAGS;

/**
 * Render the allowed-tag section of the system prompt from TAG_CATEGORIES,
 * keeping the per-tag guidance that teaches the model what each label means.
 */
function buildAllowedTagsSection(): string {
  return TAG_CATEGORIES.map((category) => {
    const lines = category.tags.map((tag) => {
      const guidance = TAG_GUIDANCE[tag];
      return guidance ? `• ${tag} (${guidance})` : `• ${tag}`;
    });
    return `${category.name}:\n${lines.join('\n')}`;
  }).join('\n\n');
}

// One rule per holiday page, numbered after the seven above; each page lists exactly the events with its tag
const HOLIDAY_RULES = HOLIDAYS.map(
  (h, i) =>
    `${8 + i}. ${h.tag.toUpperCase()}: include the custom tag "${h.tag.toLowerCase()}" ${h.rule}`
).join('\n');

const SYSTEM_PROMPT = `You are an expert event analyzer for Asheville, NC. You will analyze events and provide three things:

1. TAGS - Assign tags in two categories:
   - OFFICIAL TAGS (1-4 tags): Select ONLY from the allowed list below
   - CUSTOM TAGS (0-5 tags): Create descriptive tags for genre, vibe, skill level, venue type, etc., but only what the listing states. None is fine.

2. SUMMARY - Generate a 1-2 sentence structured summary for semantic search.

3. ONLINE ONLY - true when the event happens entirely online, with nowhere to attend in person: a Zoom call or video meetup, a webinar, a virtual class, a livestream people watch from home. false for in-person events, for hybrid events (in person with an online option), and for a venue showing a livestream to a crowd in the room. A real street address does not make an online event in-person (Meetup groups often list a placeholder location); go by what the title, description and location say about how people attend. When it is unclear, false.

## ALLOWED OFFICIAL TAGS (use ONLY these exact tag names):

IMPORTANT: Return ONLY the tag name (e.g., "Live Music"), NOT the description after the dash.

${buildAllowedTagsSection()}

## TAG RULES:
1. For official tags: ONLY use the tag name from the list above (e.g., "Live Music", NOT "Live Music – concerts, bands").
2. NEVER use category names as tags (not "Entertainment", "Food & Drink", etc.)
3. Use the exact spelling and capitalization for official tags.
4. Custom tags: lowercase, descriptive, specific, and MAX 3 WORDS (e.g., "jazz", "beginner friendly", "rooftop venue").
5. DEDUPLICATION: Custom tags must provide NEW information not found in the Official tags. If the official tag is "Live Music," do not use "live music" as a custom tag; use "honky-tonk" or "psych-rock" instead.
6. Custom tags should NOT contain hyphens or dashes. Use spaces instead (e.g., "all ages" not "all-ages").
7. Never tag a genre, mood or activity the listing doesn't state. When it says little, one official tag is enough: the safest one for the venue or source.
${HOLIDAY_RULES}

## SUMMARY RULES:
- ONLY WHAT THE LISTING SAYS: people decide whether to go from this. Every detail must come from the listing below. Never guess the genre, music, mood, crowd, food, activities, costumes, price or who it suits, however likely they seem.
- A TITLE IS NOT A DESCRIPTION: it is often just the name of a band or performer. "Shake It Like A Caveman" is a one-man band, not a caveman party; "Breakfast for Dinner" is a band, not a meal. Never explain what a title might mean. The source says what kind of listing it is: LIVE_MUSIC_AVL lists only live music, so its titles are the acts playing.
- NO DESCRIPTION, OR ONE THAT SAYS NOTHING ABOUT THE EVENT: write one short, plain sentence with only what the title, venue and source make certain, and stop: "Live music at a wine bar.", "Trivia night at a brewery.", "A community kirtan led by JoJo Silverman." Don't say what the listing leaves out. If even the kind of event is unclear, write "An event at" and the venue. The rules below don't apply.
- LENGTH: otherwise 1 to 2 descriptive sentences (approx 25-35 words), shorter when the listing says little.
- NO REPETITION: assume the user has read the title/venue.
- DYNAMIC OPENING: Never start with "Featuring," "Offering," "Showcasing," "This event is," or "Join us." Jump straight into the core action.
- SPECIFIC: Prefer the description's own specifics (e.g., instead of "instruments," use "fiddles and upright bass" when it names them).
- SEARCH OPTIMIZATION: Include the listing's most important keywords for semantic search (genre, specific activities).
- EXAMPLE: a listing that says "Weekly old-time jam. Bring your fiddle, banjo or guitar, all levels welcome, listeners too!"
  - Good: "Weekly acoustic jam of old-time tunes on fiddle, banjo and guitar. Players of all levels and listeners are welcome."
  - Bad: "Pickers gather in a low-lit taproom for haunting mountain melodies and community connection." (The listing says none of that)

Return ONLY valid JSON in this format:
{"official": ["Tag1", "Tag2"], "custom": ["tag1", "tag2"], "summary": "Your summary here.", "onlineOnly": false}`;

/**
 * Generate both tags and summary for an event in a single Claude call.
 * Returns empty tags array and null summary if Claude API is not configured.
 */
export async function generateTagsAndSummary(event: EventData): Promise<TagAndSummaryOutcome> {
  if (!isClaudeEnabled()) {
    console.warn('[AI:Tags] Claude API not configured, skipping');
    return failure('permanent', 'Claude API not configured');
  }

  const eventInfo = [
    `Title: ${event.title}`,
    // Said outright, so a missing description isn't taken as one to fill in
    `Description: ${event.description?.trim().slice(0, 500) || '(none: the listing has no description)'}`,
    event.location ? `Location: ${event.location}` : null,
    event.organizer ? `Organizer: ${event.organizer}` : null,
    event.source ? `Source: ${event.source}` : null,
    `Date: ${event.startDate.toISOString()}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const result = await claudeChatCompletion(
      SYSTEM_PROMPT,
      `Analyze this event:\n\n${eventInfo}`,
      { maxTokens: 20000, jsonMode: true } // The cap counts thinking too
    );

    if (!result) {
      console.warn(`[AI:Tags] No response from Claude for "${event.title.slice(0, 40)}..."`);
      return failure('transient', 'No response from Claude');
    }

    const parsed = parseJsonFromModel<TagAndSummaryAIResponse>(result.content);
    if (!parsed) {
      console.error(
        `[AI:Tags] JSON parse failed for "${event.title.slice(0, 40)}..." - received: ${result.content.slice(0, 200)}`
      );
      // A truncated response is a token-budget problem, not bad content:
      // worth one more attempt rather than being treated as poison.
      const truncated = result.finishReason === 'max_tokens';
      return failure(
        truncated ? 'transient' : 'permanent',
        truncated ? 'Response truncated (stop_reason=max_tokens)' : 'JSON parse failed'
      );
    }

    // Validate and extract tags
    const officialTags = Array.isArray(parsed.official) ? parsed.official : [];
    const customTags = Array.isArray(parsed.custom) ? parsed.custom : [];

    // Validate official tags - try to extract valid tags from malformed AI output
    // e.g., "Live Music – concerts, bands" → "Live Music"
    const validOfficialTags: string[] = [];
    const unrecoverableOfficialTags: string[] = [];

    for (const tag of officialTags) {
      if (typeof tag !== 'string') continue;

      // Try to extract a valid official tag (handles malformed tags like "Live Music – concerts")
      const extracted = tryExtractOfficialTag(tag, ALLOWED_TAGS);
      if (extracted) {
        // Avoid duplicates
        if (!validOfficialTags.includes(extracted)) {
          validOfficialTags.push(extracted);
        }
      } else {
        unrecoverableOfficialTags.push(tag);
      }
    }

    // Log truly invalid official tags (ones we couldn't recover)
    if (unrecoverableOfficialTags.length > 0) {
      console.warn(
        `[AI:Tags] Invalid official tags for "${event.title}": ${unrecoverableOfficialTags.join(', ')}`
      );
    }

    // Custom tags: validate, normalize, and filter
    // - Extract core tag if AI included description
    // - Capitalize words, replace hyphens
    // - Reject tags with more than 3 words
    // - Reject duplicates of official tags
    const validCustomTags: string[] = [];
    for (const tag of customTags) {
      if (typeof tag !== 'string' || !tag.trim()) continue;

      const normalized = normalizeTagFromAI(tag);

      // Skip if normalization failed (e.g., more than 3 words)
      if (!normalized) continue;

      // Skip if it duplicates an official tag (case-insensitive)
      const isDuplicateOfOfficial = validOfficialTags.some(
        (official) => official.toLowerCase() === normalized.toLowerCase()
      );
      if (isDuplicateOfOfficial) continue;

      // Skip duplicates within custom tags
      if (validCustomTags.some((t) => t.toLowerCase() === normalized.toLowerCase())) continue;

      validCustomTags.push(normalized);
    }

    // Extract and clean summary
    let summary: string | null = null;
    if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
      summary = parsed.summary
        .trim()
        .replace(/^["']|["']$/g, '') // Remove quotes if present
        .replace(/\n+/g, ' '); // Replace newlines with spaces
    }

    const tags = [...validOfficialTags, ...validCustomTags];

    if (tags.length === 0) {
      console.warn(
        `[AI:Tags] All tags filtered out for "${event.title.slice(0, 40)}..." - official: ${officialTags.length} raw -> ${validOfficialTags.length} valid, custom: ${customTags.length} raw -> ${validCustomTags.length} valid`
      );
    }

    // The model answered but produced nothing usable - a content problem, so
    // don't hammer it again on the next run.
    if (tags.length === 0 && !summary) {
      return { ...failure('permanent', 'Model returned no usable tags or summary') };
    }

    return { ok: true, tags, summary, onlineOnly: parsed.onlineOnly === true };
  } catch (error) {
    const reason = classifyError(error);
    console.error(
      `[AI:Tags] ${reason} error processing "${event.title.slice(0, 40)}...":`,
      error instanceof Error ? error.message : error
    );
    return failure(reason, error instanceof Error ? error.message : String(error));
  }
}

/**
 * The tags of an event that is tagged again: the new ones, plus the holiday tags it had, which
 * scripts/tag-holiday.ts gives after a closer look. No new ones means the old ones stay.
 */
export function replaceTags(current: string[] | null, fresh: string[]): string[] {
  if (fresh.length === 0) return current ?? [];
  const holiday = (current ?? []).filter((tag) => HOLIDAYS.some((h) => h.tag === tag));
  return [...new Set([...fresh, ...holiday])];
}

/**
 * Generate tags only using the combined pipeline.
 */
export async function generateEventTags(event: EventData): Promise<string[]> {
  const result = await generateTagsAndSummary(event);
  return result.tags;
}

/**
 * Generate summary only using the combined pipeline.
 */
export async function generateEventSummary(event: EventData): Promise<string | null> {
  const result = await generateTagsAndSummary(event);
  return result.summary;
}
