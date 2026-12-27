import OpenAI, { OpenAIError } from 'openai';
import type { ChatCompletionContentPart } from 'openai/resources/chat/completions';
import { SITE_URL } from '../seo/site';
import { GoogleGenerativeAI, type GenerativeModel } from '@google/generative-ai';
import { env, isAIEnabled as checkAIEnabled } from '../config/env';
import { withRetry } from '../utils/retry';

export { isOpenRouterEnabled } from '../config/env';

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
 * Kept separate from `getModel()` so the résumé parser stays on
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
// OPENROUTER CLIENT
// ============================================================================

export const OPENROUTER_MODEL = 'deepseek/deepseek-v4.1-flash-1214';
export type ModelEffort = 'low' | 'medium' | 'high';

const HALF_PAIR = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * A JSON request body with every half of a surrogate pair replaced by U+FFFD.
 * A text slice can cut an emoji in two. JSON.stringify writes a lone half
 * as a \udXXX escape and a whole pair as the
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

/** Never let the OpenAI SDK fall back to an unrelated OPENAI_API_KEY. */
export function getOpenRouterClient(): OpenAI | null {
  const apiKey = env.OPENROUTER_API_KEY;
  if (!apiKey) return null;
  return new OpenAI({
    apiKey,
    baseURL: 'https://openrouter.ai/api/v1',
    defaultHeaders: { 'HTTP-Referer': SITE_URL, 'X-Title': 'AVL GO' },
    // Callers have their own retry budgets and deadlines.
    maxRetries: 0,
    fetch: (input, init) =>
      fetch(
        input,
        typeof init?.body === 'string' ? { ...init, body: wellFormedJsonBody(init.body) } : init
      ),
  });
}

const DEFAULT_MAX_TOKENS = 16000;

/** Default per-attempt deadline. The SDK's own default is 10 minutes, which
 *  can swallow an entire cron budget on a single hung call. */
export const DEFAULT_MODEL_TIMEOUT_MS = 90_000;

/** A reply that didn't finish inside its deadline. */
export class ModelTimeoutError extends Error {}

/**
 * Whether a failed call says nothing about what was sent: the key, the bill,
 * throttling, an outage, a dropped connection or a timeout. Callers that write
 * a permanent verdict on failure (a fallback score) use it to hold off.
 */
export function isModelUnavailableError(error: unknown): boolean {
  if (error instanceof ModelTimeoutError) return true;
  if (!(error instanceof OpenAIError)) return false;
  const status = getErrorStatusCode(error);
  // 400, 413 and 422 are about the request itself
  return status !== 400 && status !== 413 && status !== 422;
}

/**
 * Enforce a deadline through the entire response body, even after headers arrive.
 * `outer` is the caller's own signal: its abort passes through untouched.
 */
export async function withModelDeadline<T>(
  ms: number,
  run: (signal: AbortSignal) => Promise<T>,
  outer?: AbortSignal
): Promise<T> {
  const deadline = AbortSignal.timeout(ms);
  try {
    return await run(outer ? AbortSignal.any([outer, deadline]) : deadline);
  } catch (error) {
    if (deadline.aborted && !outer?.aborted) {
      throw new ModelTimeoutError(`OpenRouter request timed out after ${Math.round(ms / 1000)}s`);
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

export interface ChatCompletionOptions {
  maxTokens?: number;
  /** Ask for one JSON object and nothing else. */
  jsonMode?: boolean;
  /** A strict structured output schema takes precedence over JSON mode. */
  jsonSchema?: Record<string, unknown>;
  /** Total attempts, including the first and one retry for invalid JSON. */
  maxRetries?: number;
  timeoutMs?: number;
  effort?: ModelEffort;
  signal?: AbortSignal;
}

export interface ChatCompletionResult {
  content: string;
  finishReason: string | null;
  usage: { inputTokens: number; outputTokens: number; totalTokens: number };
}

/** Some routes accept structured output settings but omit the schema during tool use. */
export function jsonInstructions(prompt: string, schema?: Record<string, unknown>): string {
  const shape = schema
    ? ` Match this JSON Schema exactly, including nullable fields.\n${JSON.stringify(schema)}`
    : '';
  return `${prompt}\n\nReturn only one JSON object, without code fences or citation markers.${shape}`;
}

/** OpenRouter can send an error in a 200 response if a provider fails after headers. */
export function checkRouterError(reply: unknown): void {
  if (!reply || typeof reply !== 'object' || !('error' in reply) || !reply.error) return;
  const error = reply.error as { code?: unknown; message?: string };
  const status = Number(error.code);
  throw new OpenAI.APIError(
    status >= 400 && status < 600 ? status : 502,
    error,
    error.message ?? 'OpenRouter request failed',
    undefined
  );
}

class UnparsedJsonReply extends Error {
  constructor(readonly result: ChatCompletionResult) {
    super('OpenRouter reply was not valid JSON');
  }
}

export async function chatCompletion(
  systemPrompt: string,
  userContent: string | ChatCompletionContentPart[],
  options: ChatCompletionOptions = {}
): Promise<ChatCompletionResult | null> {
  const client = getOpenRouterClient();
  if (!client) return null;

  const timeout = options.timeoutMs ?? DEFAULT_MODEL_TIMEOUT_MS;
  const usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  let invalidReplies = 0;
  const ask = async (): Promise<ChatCompletionResult> => {
    const reply = await withModelDeadline(
      timeout,
      (signal) =>
        client.chat.completions.create(
          {
            model: OPENROUTER_MODEL,
            messages: [
              {
                role: 'system',
                content:
                  options.jsonMode || options.jsonSchema
                    ? jsonInstructions(systemPrompt, options.jsonSchema)
                    : systemPrompt,
              },
              { role: 'user', content: userContent },
            ],
            max_tokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
            reasoning_effort: options.effort ?? 'low',
            response_format: options.jsonSchema
              ? {
                  type: 'json_schema',
                  json_schema: { name: 'result', strict: true, schema: options.jsonSchema },
                }
              : options.jsonMode
                ? { type: 'json_object' }
                : undefined,
          },
          { signal, timeout }
        ),
      options.signal
    );
    checkRouterError(reply);
    const choice = reply.choices?.[0];
    checkRouterError(choice);
    if (
      !choice?.message ||
      !choice.finish_reason ||
      !['stop', 'content_filter', 'length'].includes(choice.finish_reason)
    ) {
      throw new OpenAIError('OpenRouter returned no completed choice');
    }
    usage.inputTokens += reply.usage?.prompt_tokens ?? 0;
    usage.outputTokens += reply.usage?.completion_tokens ?? 0;
    usage.totalTokens = usage.inputTokens + usage.outputTokens;
    if (process.env.OPENROUTER_LOG_USAGE) console.log('[OpenRouter usage]', reply.usage);

    const finishReason = choice.message.refusal ? 'content_filter' : choice.finish_reason;
    const content = finishReason === 'content_filter' ? '' : (choice.message.content ?? '');
    const result = { content, finishReason, usage };
    if (
      (options.jsonMode || options.jsonSchema) &&
      finishReason === 'stop' &&
      parseJsonFromModel(content, 'object') === null
    ) {
      invalidReplies++;
      throw new UnparsedJsonReply(result);
    }
    return result;
  };

  try {
    return await withRetry(ask, {
      maxRetries: options.maxRetries ?? 3,
      baseDelay: 2000,
      maxDelay: 20000,
      shouldRetry: (error) =>
        !options.signal?.aborted &&
        (error instanceof UnparsedJsonReply ? invalidReplies === 1 : shouldRetryModelError(error)),
    });
  } catch (error) {
    if (error instanceof UnparsedJsonReply) return error.result;
    throw error;
  }
}

export function imagePart(url: string): ChatCompletionContentPart {
  const match = /^data:([^;]+);base64,./.exec(url);
  if (!match || !['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(match[1])) {
    throw new Error(`Unsupported image type: ${match?.[1] ?? 'unknown'}`);
  }
  return { type: 'image_url', image_url: { url } };
}

export function visionChatCompletion(
  systemPrompt: string,
  textPrompt: string,
  imageDataUrls: string[],
  options?: { maxTokens?: number }
): Promise<ChatCompletionResult | null> {
  return chatCompletion(
    systemPrompt,
    [...imageDataUrls.map(imagePart), { type: 'text', text: textPrompt }],
    {
      maxTokens: options?.maxTokens,
      timeoutMs: 180_000,
    }
  );
}
