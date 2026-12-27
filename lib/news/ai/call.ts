/**
 * The one way the news pipeline calls a model (docs/news/05-v1-plan.md §3).
 * Every call goes to OpenRouter at low effort and asks for JSON, with no retry
 * inside the run (not even for a reply that isn't JSON): a failed call is
 * retried by the next run. Callers get a
 * result object instead of an exception, so a declined request (which never
 * succeeds on retry) can be told apart from a transient failure.
 *
 * Prompt modules take a `NewsModelCaller` rather than importing this directly,
 * so scripts/news/eval-clustering.ts can put a cache in front of it.
 */

import { chatCompletion, type ChatCompletionOptions } from '@/lib/ai/provider-clients';

/** Options shared by every news call. Part of the eval's cache key. */
export const NEWS_MODEL_OPTIONS = {
  effort: 'low',
  jsonMode: true,
  maxRetries: 1,
  timeoutMs: 60_000,
} as const satisfies ChatCompletionOptions;

export interface NewsModelUsage {
  inputTokens: number;
  outputTokens: number;
}

export type NewsModelResult =
  | { ok: true; content: string; usage: NewsModelUsage }
  | {
      ok: false;
      /**
       * content_filter: OpenRouter declined the request (finish_reason "content_filter"); permanent for this text.
       * transient: throttling, a timeout, a 5xx or a network error; worth a later run.
       * fatal: OpenRouter isn't configured, or rejected the key, the bill or the model. Every
       *   call fails the same way until someone fixes the configuration, so it
       *   says nothing about the article.
       * error: anything else (a bad request, truncated or empty output).
       */
      reason: 'content_filter' | 'transient' | 'fatal' | 'error';
      error: string;
      usage: NewsModelUsage;
    };

export type NewsModelCaller = (system: string, user: string) => Promise<NewsModelResult>;

const NO_USAGE: NewsModelUsage = { inputTokens: 0, outputTokens: 0 };

function errorStatus(error: unknown): number | null {
  if (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number') {
    return error.status;
  }
  return null;
}

function isTransientError(error: unknown): boolean {
  const status = errorStatus(error);
  if (status === null) return true; // network error, timeout, abort
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

/**
 * 401/403 (the key), 402 (the account is out of credit) or 404 (no such model).
 * Keep 400 errors local to the article because its text may be the cause.
 */
function isFatalError(error: unknown): boolean {
  const status = errorStatus(error);
  return status === 401 || status === 402 || status === 403 || status === 404;
}

/** One news model call. Never throws. */
export async function callNewsModel(system: string, user: string): Promise<NewsModelResult> {
  try {
    const response = await chatCompletion(system, user, NEWS_MODEL_OPTIONS);
    if (!response) {
      return {
        ok: false,
        reason: 'fatal',
        error: 'OpenRouter API is not configured',
        usage: NO_USAGE,
      };
    }
    const usage = {
      inputTokens: response.usage.inputTokens,
      outputTokens: response.usage.outputTokens,
    };
    if (response.finishReason === 'content_filter') {
      return { ok: false, reason: 'content_filter', error: 'finish_reason=content_filter', usage };
    }
    if (!response.content || response.finishReason === 'length') {
      return {
        ok: false,
        reason: 'error',
        error: `${response.content ? 'Truncated' : 'Empty'} response (finish_reason=${response.finishReason})`,
        usage,
      };
    }
    return { ok: true, content: response.content, usage };
  } catch (error) {
    return {
      ok: false,
      reason: isFatalError(error) ? 'fatal' : isTransientError(error) ? 'transient' : 'error',
      error: error instanceof Error ? error.message : String(error),
      usage: NO_USAGE,
    };
  }
}

/** Running token totals for a pipeline run. */
export interface TokenMeter {
  in: number;
  out: number;
  calls: number;
}

/** `call`, with every result's usage added to `meter`. */
export function meteredCaller(call: NewsModelCaller, meter: TokenMeter): NewsModelCaller {
  return async (system, user) => {
    const result = await call(system, user);
    meter.in += result.usage.inputTokens;
    meter.out += result.usage.outputTokens;
    meter.calls++;
    return result;
  };
}
