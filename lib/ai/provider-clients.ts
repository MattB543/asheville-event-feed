import Anthropic, { AnthropicError } from '@anthropic-ai/sdk';
import { GoogleGenerativeAI, type GenerativeModel } from '@google/generative-ai';
import { env, isAIEnabled as checkAIEnabled } from '../config/env';
import { withRetry } from '../utils/retry';

// ============================================================================
// JSON PARSING UTILITIES
// ============================================================================

/**
 * Parse JSON out of a raw LLM response, tolerating the common ways models wrap
 * or pad their output. Strategy:
 *   1. Strip surrounding markdown code fences (```json ... ``` or ``` ... ```).
 *   2. Try JSON.parse on the cleaned string.
 *   3. On failure, scan for balanced `{...}` and `[...]` values, respecting
 *      quoted strings, and parse the first valid candidate.
 *   4. Return null if nothing parses.
 *
 * This is intentionally more tolerant than any single call site's inline
 * parsing, so callers only gain robustness. Callers keep their own failure
 * handling (logging, defaults, throwing) around a null return.
 */
export function parseJsonFromModel<T>(
  raw: string,
  mode: 'object' | 'array' | 'auto' = 'auto'
): T | null {
  if (!raw) return null;

  // Strip surrounding markdown code fences if present.
  let cleaned = raw.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```\s*$/, '')
      .trim();
  }

  // First attempt: parse the cleaned string as-is.
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Fall through to bracket extraction.
  }

  // Second attempt: scan for balanced JSON values. Using the last closing
  // bracket is unsafe when a model adds prose containing braces afterward.
  const allowedOpeners = mode === 'object' ? '{' : mode === 'array' ? '[' : '{[';
  for (let start = 0; start < cleaned.length; start++) {
    const opener = cleaned[start];
    if (!allowedOpeners.includes(opener)) continue;

    const closer = opener === '{' ? '}' : ']';
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;

    for (let index = start; index < cleaned.length; index++) {
      const char = cleaned[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === opener) depth++;
      else if (char === closer && --depth === 0) {
        end = index;
        break;
      }
    }

    if (end === -1) continue;
    try {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    } catch {
      // Continue scanning in case the prose contains brackets before the JSON.
    }
  }

  return null;
}

// ============================================================================
// GEMINI CLIENTS
// ============================================================================

let geminiClient: GoogleGenerativeAI | null = null;
let geminiModel: GenerativeModel | null = null;
let geminiEmbeddingModel: GenerativeModel | null = null;
let geminiVisionModel: GenerativeModel | null = null;

/** Default model for image understanding (poster extraction). */
export const DEFAULT_GEMINI_VISION_MODEL = 'gemini-3.7-flash';

// Lazily get or create the model - reads env var at call time, not module load time
export function getModel(): GenerativeModel | null {
  const apiKey = env.GEMINI_API_KEY;

  if (!apiKey) {
    return null;
  }

  if (!geminiClient) {
    geminiClient = new GoogleGenerativeAI(apiKey);
  }

  if (!geminiModel) {
    geminiModel = geminiClient.getGenerativeModel({ model: 'gemini-2.5-flash' });
  }

  return geminiModel;
}

/**
 * Lazily get or create the vision model used for image understanding.
 *
 * Kept separate from `getModel()` so the tagging/summarization path stays on
 * gemini-2.5-flash while vision work runs on a newer model. Overridable via
 * `GEMINI_VISION_MODEL` so a bad model id is an env fix, not a deploy.
 * Returns null when no API key is configured - callers must handle it.
 */
export function getVisionModel(): GenerativeModel | null {
  const apiKey = env.GEMINI_API_KEY;

  if (!apiKey) {
    return null;
  }

  if (!geminiClient) {
    geminiClient = new GoogleGenerativeAI(apiKey);
  }

  if (!geminiVisionModel) {
    geminiVisionModel = geminiClient.getGenerativeModel({
      model: env.GEMINI_VISION_MODEL ?? DEFAULT_GEMINI_VISION_MODEL,
    });
  }

  return geminiVisionModel;
}

// Lazily get or create the embedding model (gemini-embedding-001)
export function getEmbeddingModel(): GenerativeModel | null {
  const apiKey = env.GEMINI_API_KEY;

  if (!apiKey) {
    return null;
  }

  if (!geminiClient) {
    geminiClient = new GoogleGenerativeAI(apiKey);
  }

  if (!geminiEmbeddingModel) {
    geminiEmbeddingModel = geminiClient.getGenerativeModel({
      model: 'gemini-embedding-001',
    });
  }

  return geminiEmbeddingModel;
}

export function isAIEnabled(): boolean {
  return checkAIEnabled();
}

// ============================================================================
// CLAUDE (ANTHROPIC) CLIENT
// ============================================================================

/** Every text call on the site uses this model unless CLAUDE_MODEL names another. */
export const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-5-5';

export type ClaudeEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * Sent with every request: when Claude declines one for policy reasons, Anthropic reruns it on
 * the model it recommends for that case, inside the same call. A model with no such fallback
 * just runs alone.
 */
export const CLAUDE_REFUSAL_FALLBACK = {
  betas: ['server-side-fallback-2026-07-01'],
  fallbacks: 'default',
} satisfies Pick<Anthropic.Beta.MessageCreateParams, 'betas' | 'fallbacks'>;

let claudeClient: Anthropic | null = null;

function getClaudeApiKey(): string | undefined {
  return process.env.CLAUDE_API_KEY || process.env.ANTHROPIC_API_KEY;
}

/** Whether the Claude API key is set (CLAUDE_API_KEY, or ANTHROPIC_API_KEY). */
export function isClaudeEnabled(): boolean {
  return !!getClaudeApiKey();
}

const HALF_PAIR = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * A JSON request body with every half of a surrogate pair replaced by U+FFFD.
 * `text.slice(0, 500)` that cuts an emoji in two leaves one half behind, and Claude
 * answers such a request with 400 "The request body is not valid JSON" (Azure took
 * it). JSON.stringify writes a lone half as a \udXXX escape and a whole pair as the
 * characters themselves, so a body without that escape is returned as it came.
 */
export function wellFormedJsonBody(body: string): string {
  if (!/\\ud[89a-f][0-9a-f]{2}/i.test(body)) return body;
  try {
    return JSON.stringify(
      JSON.parse(body, (_key, value: unknown) =>
        typeof value === 'string' ? value.replace(HALF_PAIR, '\uFFFD') : value
      )
    );
  } catch {
    return body;
  }
}

/**
 * The shared client, or null without a key. Retries are the caller's: the SDK's are
 * off. Every request body goes through wellFormedJsonBody.
 */
export function getClaudeClient(): Anthropic | null {
  if (claudeClient) return claudeClient;
  const apiKey = getClaudeApiKey();
  if (!apiKey) return null;
  claudeClient = new Anthropic({
    apiKey,
    maxRetries: 0,
    fetch: (input, init) =>
      fetch(
        input,
        typeof init?.body === 'string' ? { ...init, body: wellFormedJsonBody(init.body) } : init
      ),
  });
  return claudeClient;
}

export function getClaudeModel(): string {
  return process.env.CLAUDE_MODEL || DEFAULT_CLAUDE_MODEL;
}

/** Default cap on thinking plus the answer: thinking can't be turned off and counts toward it. */
const DEFAULT_MAX_TOKENS = 16000;

/** Default per-attempt deadline. The SDK's own default is 10 minutes, which
 *  can swallow an entire cron budget on a single hung call. */
export const DEFAULT_CLAUDE_TIMEOUT_MS = 90_000;

/** A reply that didn't finish inside its deadline. */
export class ClaudeTimeoutError extends Error {}

/**
 * Whether a failed call says nothing about what was sent: the key, the bill,
 * throttling, an outage, a dropped connection or a timeout. Callers that write
 * a permanent verdict on failure (a fallback score) use it to hold off.
 */
export function isModelUnavailableError(error: unknown): boolean {
  if (error instanceof ClaudeTimeoutError) return true;
  if (!(error instanceof AnthropicError)) return false;
  const status = getErrorStatusCode(error);
  // 400, 413 and 422 are about the request itself
  return status !== 400 && status !== 413 && status !== 422;
}

/**
 * Runs a streamed request under a deadline for the whole reply. The SDK's own
 * `timeout` only covers the wait for the response headers; once a stream has
 * opened it can run on for as long as it sends something every 5 minutes.
 * `outer` is the caller's own signal: its abort passes through untouched.
 */
export async function withClaudeDeadline<T>(
  ms: number,
  run: (signal: AbortSignal) => Promise<T>,
  outer?: AbortSignal
): Promise<T> {
  const deadline = AbortSignal.timeout(ms);
  try {
    return await run(outer ? AbortSignal.any([outer, deadline]) : deadline);
  } catch (error) {
    if (deadline.aborted && !outer?.aborted) {
      throw new ClaudeTimeoutError(`Claude request timed out after ${Math.round(ms / 1000)}s`);
    }
    throw error;
  }
}

function getErrorStatusCode(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  if ('status' in error && typeof error.status === 'number') {
    return error.status;
  }
  if ('statusCode' in error && typeof error.statusCode === 'number') {
    return error.statusCode;
  }
  return null;
}

/**
 * Retry throttling and transient server-side failures only (529 "overloaded"
 * included). 4xx auth/validation errors will not change on a retry.
 */
export function shouldRetryModelError(error: unknown): boolean {
  const status = getErrorStatusCode(error);
  if (status === null) {
    return true;
  }
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

export interface ClaudeChatCompletionOptions {
  /** max_tokens, thinking included (default: 16000) */
  maxTokens?: number;
  /** Ask for one JSON object and nothing else */
  jsonMode?: boolean;
  /**
   * A JSON schema the reply must match (Claude's structured outputs), for a
   * reply that has to parse every time. Every object in it needs
   * `additionalProperties: false` and all its properties `required`.
   */
  jsonSchema?: Record<string, unknown>;
  /** Total attempts, including the first and a re-ask for a JSON reply that didn't parse (default: 3) */
  maxRetries?: number;
  /** Per-attempt deadline in ms (default: 90s) */
  timeoutMs?: number;
  /** Model to call (default: CLAUDE_MODEL, else claude-sonnet-5-5) */
  model?: string;
  /**
   * How hard the model thinks (default: low, Anthropic's starting point for
   * classification and extraction). Calls that remove or rank rows pass medium.
   */
  effort?: ClaudeEffort;
  /** The caller's own: once aborted, the call stops and isn't retried */
  signal?: AbortSignal;
}

export interface ClaudeChatCompletionResult {
  content: string;
  /** Claude's stop_reason: 'end_turn' | 'max_tokens' | 'refusal' | ... - lets
   *  callers tell a truncated or declined response apart from a parse failure. */
  finishReason: string | null;
  usage: {
    /** Every prompt token, whether read from the cache or not */
    inputTokens: number;
    /** Thinking included */
    outputTokens: number;
    totalTokens: number;
  };
}

/** Claude has no JSON mode without a schema; its prompts already describe the object. */
const JSON_ONLY = 'Respond with one JSON object and nothing else: no prose, no code fences.';

/** The reply's text. Thinking blocks come first and are skipped. */
export function claudeText(message: Pick<Anthropic.Beta.BetaMessage, 'content'>): string {
  return message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
}

function claudeUsage(usages: Anthropic.Beta.BetaUsage[]): ClaudeChatCompletionResult['usage'] {
  let inputTokens = 0;
  let outputTokens = 0;
  for (const usage of usages) {
    inputTokens +=
      usage.input_tokens +
      (usage.cache_creation_input_tokens ?? 0) +
      (usage.cache_read_input_tokens ?? 0);
    outputTokens += usage.output_tokens;
  }
  return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens };
}

/** A finished reply that was meant to be JSON and doesn't parse: worth asking for once more. */
class UnparsedJsonReply extends Error {
  constructor(readonly reply: Anthropic.Beta.BetaMessage) {
    super('Claude reply was not valid JSON');
  }
}

/**
 * One system prompt and one user message to Claude.
 *
 * Retries throttling/5xx with backoff and enforces its own deadline on each
 * attempt; SDK-level retries are disabled so the two don't multiply. The system prompt
 * is marked for caching: a cron sends the same one for every event, and a
 * cached read costs a twentieth of a fresh one. Streamed, so a large maxTokens
 * can't trip the SDK's limit on non-streaming requests.
 */
export async function claudeChatCompletion(
  systemPrompt: string,
  userContent: string | Anthropic.Beta.BetaContentBlockParam[],
  options?: ClaudeChatCompletionOptions
): Promise<ClaudeChatCompletionResult | null> {
  const client = getClaudeClient();
  if (!client) {
    console.warn('[Claude] Client not configured');
    return null;
  }

  const timeoutMs = options?.timeoutMs ?? DEFAULT_CLAUDE_TIMEOUT_MS;
  const askOnce = () =>
    withClaudeDeadline(
      timeoutMs,
      (signal) =>
        client.beta.messages
          .stream(
            {
              model: options?.model ?? getClaudeModel(),
              max_tokens: options?.maxTokens ?? DEFAULT_MAX_TOKENS,
              system: [
                {
                  type: 'text',
                  text: options?.jsonMode ? `${systemPrompt}\n\n${JSON_ONLY}` : systemPrompt,
                  cache_control: { type: 'ephemeral' },
                },
              ],
              messages: [{ role: 'user', content: userContent }],
              output_config: {
                effort: options?.effort ?? 'low',
                ...(options?.jsonSchema
                  ? { format: { type: 'json_schema', schema: options.jsonSchema } }
                  : {}),
              },
              ...CLAUDE_REFUSAL_FALLBACK,
            },
            { signal, timeout: timeoutMs }
          )
          .finalMessage(),
      options?.signal
    );

  // Nothing constrains the reply to JSON the way Azure's JSON mode did, and the
  // model does on occasion mistype it (a stray quote in a long list). Such a reply
  // is asked for once more, as one of the call's attempts; if that was the last
  // attempt, or the second reply is no better, the caller gets the reply as it is.
  const unparsed: Anthropic.Beta.BetaMessage[] = [];
  let message: Anthropic.Beta.BetaMessage;
  try {
    message = await withRetry(
      async () => {
        const reply = await askOnce();
        if (
          options?.jsonMode &&
          reply.stop_reason === 'end_turn' &&
          // 'object': a broken reply can still hold a whole array or string somewhere inside
          parseJsonFromModel(claudeText(reply), 'object') === null
        ) {
          unparsed.push(reply);
          throw new UnparsedJsonReply(reply);
        }
        return reply;
      },
      {
        maxRetries: options?.maxRetries ?? 3,
        baseDelay: 2000,
        maxDelay: 20000,
        shouldRetry: (error) =>
          !options?.signal?.aborted &&
          (error instanceof UnparsedJsonReply
            ? unparsed.length === 1
            : shouldRetryModelError(error)),
      }
    );
  } catch (error) {
    if (!(error instanceof UnparsedJsonReply)) throw error;
    message = error.reply;
  }
  const usages = [...new Set([...unparsed, message])].map((reply) => reply.usage);

  // CLAUDE_LOG_USAGE=1 prints each call's tokens, for working out what a job costs
  if (process.env.CLAUDE_LOG_USAGE) console.log('[Claude usage]', JSON.stringify(usages));

  const content = claudeText(message);
  if (!content) {
    console.warn('[Claude] Empty response:', {
      stopReason: message.stop_reason,
      stopDetails: message.stop_details,
      outputTokens: message.usage.output_tokens,
    });
  }

  return { content, finishReason: message.stop_reason, usage: claudeUsage(usages) };
}

const CLAUDE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
type ClaudeImageType = (typeof CLAUDE_IMAGE_TYPES)[number];

/**
 * A text prompt with images (base64 data URLs) to Claude.
 * Returns the response content and token usage.
 */
export async function claudeVisionChatCompletion(
  systemPrompt: string,
  textPrompt: string,
  imageDataUrls: string[],
  options?: { maxTokens?: number }
): Promise<Pick<ClaudeChatCompletionResult, 'content' | 'usage'> | null> {
  const images = imageDataUrls.map((url): Anthropic.Beta.BetaImageBlockParam => {
    const match = /^data:([^;]+);base64,([\s\S]+)$/.exec(url);
    const mediaType = CLAUDE_IMAGE_TYPES.find((type) => type === match?.[1]);
    if (!match || !mediaType) throw new Error(`Unsupported image type: ${match?.[1] ?? 'unknown'}`);
    return {
      type: 'image',
      source: { type: 'base64', media_type: mediaType satisfies ClaudeImageType, data: match[2] },
    };
  });
  return claudeChatCompletion(systemPrompt, [...images, { type: 'text', text: textPrompt }], {
    maxTokens: options?.maxTokens,
    timeoutMs: 180_000,
  });
}
