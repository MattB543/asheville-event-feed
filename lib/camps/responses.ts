/**
 * The camps pipeline's model call: Claude with its server-side web search and web fetch tools,
 * answering in a JSON schema. (Until 2026-12 this was Azure's Responses API with `web_search`,
 * which is where the names come from.)
 *
 * Claude runs the searches itself inside one request. A long run can come back paused
 * (`pause_turn`); sending the same conversation back with the paused turn appended continues it.
 *
 * The schema is not enforced by the API: Claude's structured outputs allow 16 nullable fields and
 * the extraction schema has 49 (a 400). It goes in the prompt instead, and the reply is checked
 * against it here (`conformToSchema`); a reply that doesn't fit comes back with a status other
 * than 'completed', which every caller already treats as a failed attempt.
 */
import type Anthropic from '@anthropic-ai/sdk';
import {
  CLAUDE_REFUSAL_FALLBACK,
  type ClaudeEffort,
  getClaudeClient,
  getClaudeModel,
  isClaudeEnabled,
  parseJsonFromModel,
  shouldRetryModelError,
  withClaudeDeadline,
} from '@/lib/ai/provider-clients';

const DEFAULT_TIMEOUT_MS = 6 * 60 * 1000;
const DEFAULT_MAX_TOKENS = 32000;
const ATTEMPTS = 3;
/** How many times one call may be continued after `pause_turn` */
const MAX_CONTINUATIONS = 8;
/** Guards on one call's web use, continuations included: each search is billed, and each page read is input tokens */
const MAX_SEARCHES = 15;
const MAX_FETCHES = 10;
const MAX_FETCH_TOKENS = 20000;

type Schema = Record<string, unknown>;

export interface ResponsesRequest {
  input: string;
  instructions?: string;
  model?: string;
  webSearch?: boolean;
  effort?: ClaudeEffort;
  /** The JSON schema the final message must match. */
  jsonSchema?: { name: string; schema: Schema };
  /** Thinking included */
  maxOutputTokens?: number;
  /** One attempt's deadline, continuations after `pause_turn` included (default: 6 minutes) */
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
   * 'completed', or 'incomplete:<why>': a stop_reason (max_tokens, refusal, pause_turn),
   * invalid_json, schema with the first thing that didn't fit, or web_tools when Claude's
   * search or fetch was down or throttled and nothing it tried came back.
   */
  status: string;
  ms: number;
  model: string;
}

/** Whether this process can call the camps model: a run that can't leaves re-extraction to one that can. */
export function campsModelConfigured(): boolean {
  return isClaudeEnabled();
}

export async function createResponse(request: ResponsesRequest): Promise<ResponsesResult> {
  const { signal } = request;
  const client = getClaudeClient();
  if (!client) throw new Error('CLAUDE_API_KEY is not set');
  const started = Date.now();
  let lastError: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      return await withClaudeDeadline(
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
    `Claude API failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`
  );
}

/** How long a throttled reply asks us to wait, capped at two minutes; 0 when it doesn't say. */
function retryAfterMs(error: unknown): number {
  const headers =
    error && typeof error === 'object' && 'headers' in error ? error.headers : undefined;
  const seconds = headers instanceof Headers ? Number(headers.get('retry-after')) : NaN;
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 120) * 1000 : 0;
}

function schemaInstructions(schema: Schema): string {
  return `OUTPUT FORMAT
Reply with one JSON object and nothing else: no prose before or after it, no code fences, no citation markers. It must match this JSON Schema exactly. Include every property, using null where the schema allows null and there is no value, and add no property the schema doesn't list.
${JSON.stringify(schema)}`;
}

async function runOnce(
  client: Anthropic,
  request: ResponsesRequest,
  started: number,
  signal: AbortSignal
): Promise<ResponsesResult> {
  const model = request.model ?? getClaudeModel();
  const schema = request.jsonSchema?.schema;
  const system = [request.instructions, schema && schemaInstructions(schema)]
    .filter(Boolean)
    .join('\n\n');
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: request.input }];
  // `max_uses` counts within one request, so a continuation gets what the turns before it left
  // (at least 1: the tools have to stay declared, and 0 isn't accepted)
  const used = { web_search: 0, web_fetch: 0 };
  const tools = (): Anthropic.Beta.BetaToolUnion[] => [
    {
      type: 'web_search_20260318',
      name: 'web_search',
      max_uses: Math.max(1, MAX_SEARCHES - used.web_search),
    },
    {
      type: 'web_fetch_20260318',
      name: 'web_fetch',
      max_uses: Math.max(1, MAX_FETCHES - used.web_fetch),
      max_content_tokens: MAX_FETCH_TOKENS,
    },
  ];
  /** Web results that came back, and the error codes of those that didn't for want of the tool */
  let webResults = 0;
  const webOutages: string[] = [];

  const usage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
  const searches: string[] = [];
  const citations: UrlCitation[] = [];
  // Every turn's blocks, in order: the answer is read from all of them
  const blocks: Anthropic.Beta.BetaContentBlock[] = [];
  let message: Anthropic.Beta.BetaMessage;
  for (let turn = 0; ; turn++) {
    message = await client.beta.messages
      .stream(
        {
          model,
          max_tokens: request.maxOutputTokens ?? DEFAULT_MAX_TOKENS,
          // The same for every provider of a run, so the rest read it from the cache
          ...(system
            ? { system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] }
            : {}),
          messages,
          ...(request.webSearch ? { tools: tools() } : {}),
          output_config: { effort: request.effort ?? 'low' },
          ...CLAUDE_REFUSAL_FALLBACK,
        },
        { signal, timeout: request.timeoutMs ?? DEFAULT_TIMEOUT_MS }
      )
      .finalMessage();
    blocks.push(...message.content);

    const cached = message.usage.cache_read_input_tokens ?? 0;
    usage.inputTokens +=
      message.usage.input_tokens + (message.usage.cache_creation_input_tokens ?? 0) + cached;
    usage.cachedInputTokens += cached;
    usage.outputTokens += message.usage.output_tokens;
    usage.reasoningTokens += message.usage.output_tokens_details?.thinking_tokens ?? 0;
    for (const block of message.content) {
      if (block.type === 'server_tool_use') {
        const input = block.input as { query?: unknown; url?: unknown };
        if (typeof input.query === 'string') searches.push(input.query);
        else if (typeof input.url === 'string') searches.push(`open ${input.url}`);
        if (block.name === 'web_search' || block.name === 'web_fetch') used[block.name]++;
      }
      if (block.type === 'web_search_tool_result' || block.type === 'web_fetch_tool_result') {
        const code = 'error_code' in block.content ? block.content.error_code : null;
        if (code === 'unavailable' || code === 'too_many_requests') webOutages.push(code);
        else if (code === null) webResults++;
      }
      if (block.type !== 'text') continue;
      for (const citation of block.citations ?? []) {
        if (citation.type === 'web_search_result_location') {
          citations.push({ url: citation.url, title: citation.title ?? undefined });
        }
      }
    }

    if (message.stop_reason !== 'pause_turn' || turn >= MAX_CONTINUATIONS) break;
    messages.push({
      role: 'assistant',
      content: message.content as Anthropic.Beta.BetaContentBlockParam[],
    });
  }

  let text = answerText(blocks);
  let status =
    message.stop_reason === 'end_turn' ? 'completed' : `incomplete:${message.stop_reason}`;
  // An answer written with the web tools down isn't one to keep ("found nothing" would be saved)
  if (status === 'completed' && webOutages.length > 0 && webResults === 0) {
    status = `incomplete:web_tools (${webOutages[0]})`;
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
    model: message.model,
  };
}

/** The text after the model's last tool use: anything it wrote between searches isn't the answer. */
function answerText(blocks: Anthropic.Beta.BetaContentBlock[]): string {
  let text = '';
  for (const block of blocks) {
    if (block.type === 'text') text += block.text;
    else if (block.type !== 'thinking' && block.type !== 'redacted_thinking') text = '';
  }
  return text;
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
