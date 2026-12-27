/** OpenRouter's Responses API runs the camps web tools and reports each lookup.
 * Check the final JSON against the local schema before any extraction can be saved.
 */
import type OpenAI from 'openai';
import {
  checkRouterError,
  type ModelEffort,
  getOpenRouterClient,
  isOpenRouterEnabled,
  jsonInstructions,
  OPENROUTER_MODEL,
  parseJsonFromModel,
  shouldRetryModelError,
  withModelDeadline,
} from '@/lib/ai/provider-clients';

const DEFAULT_TIMEOUT_MS = 6 * 60 * 1000;
const DEFAULT_MAX_TOKENS = 32000;
const ATTEMPTS = 3;
const MAX_SEARCHES = 15;
const MAX_FETCHES = 10;
const MAX_FETCH_TOKENS = 20000;

type Schema = Record<string, unknown>;

export interface ResponsesRequest {
  input: string;
  instructions?: string;
  webSearch?: boolean;
  /** Smaller per-tool ceiling for a follow-up on just a few programs. */
  lookupLimit?: number;
  /** Includes replies that need another attempt, without the queries or page text. */
  onUsage?: (usage: CampModelUsage) => void;
  effort?: ModelEffort;
  /** The JSON schema the final message must match. */
  jsonSchema?: { name: string; schema: Schema };
  /** Thinking included */
  maxOutputTokens?: number;
  /** One attempt's deadline, web tools included (default: 6 minutes) */
  timeoutMs?: number;
  /** Aborting it ends the call, its retries and the waits between them, with the signal's reason. */
  signal?: AbortSignal;
}

export interface UrlCitation {
  url: string;
  title?: string;
}

export interface ResponsesResult {
  text: string;
  citations: UrlCitation[];
  /** Each web search's query (or "open <url>" for a page it read), in order. */
  searches: string[];
  usage: {
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
  };
  /**
   * 'completed' or an incomplete result with the reason (including schema or web tool failures).
   */
  status: string;
  ms: number;
  model: string;
}

export interface CampModelUsage extends Pick<ResponsesResult, 'model' | 'usage'> {
  searches: number;
  fetches: number;
  /** OpenRouter's reported cost for this response, when supplied. */
  cost?: number;
}

/** Whether this process can call the camps model: a run that can't leaves re-extraction to one that can. */
export function campsModelConfigured(): boolean {
  return isOpenRouterEnabled();
}

export async function createResponse(request: ResponsesRequest): Promise<ResponsesResult> {
  const { signal } = request;
  const client = getOpenRouterClient();
  if (!client) throw new Error('OPENROUTER_API_KEY is not set');
  const started = Date.now();
  let lastError: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      return await withModelDeadline(
        request.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        (deadline) => runOnce(client, request, started, deadline),
        signal
      );
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      lastError = error;
      if (!shouldRetryModelError(error) || attempt === ATTEMPTS) break;
      await sleep(Math.max(10000 * attempt, retryAfterMs(error)), signal);
    }
  }
  throw new Error(
    `OpenRouter API failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`
  );
}

/** How long a throttled reply asks us to wait, capped at two minutes; 0 when it doesn't say. */
function retryAfterMs(error: unknown): number {
  const headers =
    error && typeof error === 'object' && 'headers' in error ? error.headers : undefined;
  const seconds = headers instanceof Headers ? Number(headers.get('retry-after')) : NaN;
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 120) * 1000 : 0;
}

// OpenRouter-specific server tool items are not in the OpenAI SDK's Responses types.
type ToolResult =
  | {
      type: 'openrouter:web_search';
      action?: { query?: string };
    }
  | {
      type: 'openrouter:web_fetch';
      url?: string;
    };

interface RouterResponse {
  model: string;
  status: string;
  incomplete_details?: { reason?: string };
  usage?: {
    cost?: number;
    input_tokens: number;
    input_tokens_details?: { cached_tokens?: number };
    output_tokens: number;
    output_tokens_details?: { reasoning_tokens?: number };
  };
  output: Array<
    | (ToolResult & { status: string })
    | { type: 'reasoning' }
    | {
        type: 'message';
        content: Array<{
          type: string;
          text?: string;
          annotations?: Array<{ type: string; url?: string; title?: string }>;
        }>;
      }
  >;
}

async function runOnce(
  client: OpenAI,
  request: ResponsesRequest,
  started: number,
  signal: AbortSignal
): Promise<ResponsesResult> {
  const schema = request.jsonSchema?.schema;
  const searchLimit = Math.min(request.lookupLimit ?? MAX_SEARCHES, MAX_SEARCHES);
  const fetchLimit = Math.min(request.lookupLimit ?? MAX_FETCHES, MAX_FETCHES);
  const response = await client.post<RouterResponse>('/responses', {
    signal,
    timeout: request.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    body: {
      model: OPENROUTER_MODEL,
      input: request.input,
      instructions: schema
        ? jsonInstructions(request.instructions ?? '', schema)
        : request.instructions,
      max_output_tokens: request.maxOutputTokens ?? DEFAULT_MAX_TOKENS,
      reasoning: { effort: request.effort ?? 'low' },
      ...(request.jsonSchema && {
        text: { format: { type: 'json_schema', strict: true, ...request.jsonSchema } },
      }),
      ...(request.webSearch && {
        tools: [
          { type: 'openrouter:web_search', parameters: { max_uses: searchLimit } },
          {
            type: 'openrouter:web_fetch',
            parameters: {
              max_uses: fetchLimit,
              max_content_tokens: MAX_FETCH_TOKENS,
            },
          },
        ],
        max_tool_calls: searchLimit + fetchLimit,
      }),
    },
  });
  checkRouterError(response);
  const { usage: tokens } = response;
  const usage = {
    inputTokens: tokens?.input_tokens ?? 0,
    cachedInputTokens: tokens?.input_tokens_details?.cached_tokens ?? 0,
    outputTokens: tokens?.output_tokens ?? 0,
    reasoningTokens: tokens?.output_tokens_details?.reasoning_tokens ?? 0,
  };
  const searches: string[] = [];
  const citations: UrlCitation[] = [];
  let text = '';
  let status =
    response.status === 'completed'
      ? 'completed'
      : `incomplete:${response.incomplete_details?.reason ?? response.status}`;
  let webResults = 0;
  let searchCount = 0;
  let fetchCount = 0;
  let webFailure: string | undefined;
  for (const item of response.output ?? []) {
    if (item.type === 'openrouter:web_search' || item.type === 'openrouter:web_fetch') {
      // Ignore any commentary before or between tool calls.
      text = '';
      if (item.type === 'openrouter:web_search') {
        searchCount++;
        if (item.action?.query) searches.push(item.action.query);
      } else {
        fetchCount++;
        if (item.url) searches.push(`open ${item.url}`);
      }
      if (item.status === 'completed') webResults++;
      else webFailure ??= item.status;
    }
    if (item.type !== 'message') continue;
    for (const part of item.content) {
      if (part.type === 'refusal') status = 'incomplete:content_filter';
      if (part.type !== 'output_text') continue;
      text += part.text ?? '';
      for (const annotation of part.annotations ?? []) {
        if (annotation.type === 'url_citation' && annotation.url) {
          citations.push({ url: annotation.url, title: annotation.title });
        }
      }
    }
  }
  request.onUsage?.({
    model: response.model,
    usage,
    searches: searchCount,
    fetches: fetchCount,
    ...(typeof tokens?.cost === 'number' && { cost: tokens.cost }),
  });
  // Never save "nothing found" when every attempted lookup failed.
  if (status === 'completed' && webFailure && !webResults) {
    status = `incomplete:web_tools (${webFailure})`;
  }
  if (schema && status === 'completed') {
    const parsed = parseJsonFromModel<unknown>(text, 'object');
    const problems: string[] = [];
    const conformed = parsed === null ? null : conformToSchema(parsed, schema, '$', problems);
    if (parsed === null) status = 'incomplete:invalid_json';
    else if (problems.length > 0) status = `incomplete:schema (${problems[0]})`;
    else text = JSON.stringify(conformed);
  }

  return {
    text,
    citations,
    searches,
    usage,
    status,
    ms: Date.now() - started,
    model: response.model,
  };
}

function isType(value: unknown, type: unknown): boolean {
  if (type === 'null') return value === null;
  if (type === 'array') return Array.isArray(value);
  if (type === 'object')
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  if (type === 'integer') return Number.isInteger(value);
  return typeof value === type;
}

function allowsNull(schema: Schema): boolean {
  if (schema.type === 'null') return true;
  if (Array.isArray(schema.type) && schema.type.includes('null')) return true;
  return Array.isArray(schema.anyOf) && (schema.anyOf as Schema[]).some(allowsNull);
}

/**
 * Checks a reply against the schema it was asked for, covering what the camps schemas use: type,
 * enum, anyOf, properties, required and items. Returns the value with two harmless slips put right
 * (a missing property that may be null becomes null; a property the schema doesn't list is dropped)
 * and adds everything else that doesn't fit to `problems`.
 */
export function conformToSchema(
  value: unknown,
  schema: Schema,
  path: string,
  problems: string[]
): unknown {
  if (Array.isArray(schema.anyOf)) {
    // The first branch the value fits; failing all, the problems of the first one that isn't null
    let reported: string[] | null = null;
    for (const branch of schema.anyOf as Schema[]) {
      const found: string[] = [];
      const result = conformToSchema(value, branch, path, found);
      if (found.length === 0) return result;
      if (!reported && branch.type !== 'null') reported = found;
    }
    problems.push(...(reported ?? [`${path}: fits none of the allowed shapes`]));
    return value;
  }
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  if (types.length > 0 && !types.some((type) => isType(value, type))) {
    problems.push(`${path}: expected ${types.join(' or ')}`);
    return value;
  }
  if (value === null) return value;
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    problems.push(`${path}: ${JSON.stringify(value)} is not an allowed value`);
    return value;
  }
  if (Array.isArray(value)) {
    const items = schema.items as Schema | undefined;
    return items
      ? value.map((item, i) => conformToSchema(item, items, `${path}[${i}]`, problems))
      : value;
  }
  if (typeof value === 'object' && schema.properties) {
    const properties = schema.properties as Record<string, Schema>;
    const given = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const [key, property] of Object.entries(properties)) {
      if (key in given) {
        result[key] = conformToSchema(given[key], property, `${path}.${key}`, problems);
      } else if (allowsNull(property)) {
        result[key] = null;
      } else {
        problems.push(`${path}.${key}: missing`);
      }
    }
    return result;
  }
  return value;
}

/** Throws the signal's reason as soon as it aborts. */
async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
  signal?.throwIfAborted();
}
