import type Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import type {
  ChatCompletionMessage,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';
import {
  CLAUDE_REFUSAL_FALLBACK,
  claudeText,
  getClaudeClient,
  getClaudeModel,
} from '@/lib/ai/provider-clients';
import { CHAT_TOOLS } from './tools';
import type { ChatModel } from './runner';
import { SITE_URL } from '@/lib/seo/site';

/** OpenRouter's model when OPENROUTER_CHAT_MODEL is unset (events and camps chats). */
export const DEFAULT_OPENROUTER_CHAT_MODEL = 'deepseek/deepseek-v4.1-flash';

type ChatProvider = 'claude' | 'openrouter';

interface ChatModelOptions {
  tools?: ChatCompletionTool[];
  title?: string;
}

/** `tools` and `title` default to the events chat's; the camps chat passes its own. */
export function createChatModel(
  provider: ChatProvider,
  signal: AbortSignal,
  { tools = CHAT_TOOLS, title = 'AVL GO Event Finder' }: ChatModelOptions = {}
): ChatModel {
  return provider === 'claude'
    ? createClaudeChatModel(signal, tools)
    : createOpenRouterChatModel(signal, tools, title);
}

function createOpenRouterChatModel(
  signal: AbortSignal,
  tools: ChatCompletionTool[],
  title: string
): ChatModel {
  const client = new OpenAI({
    apiKey: process.env.OPENROUTER_API_KEY,
    baseURL: 'https://openrouter.ai/api/v1',
    defaultHeaders: {
      'HTTP-Referer': SITE_URL,
      'X-Title': title,
    },
    maxRetries: 0,
  });
  const model = process.env.OPENROUTER_CHAT_MODEL || DEFAULT_OPENROUTER_CHAT_MODEL;
  const requestOptions = { signal, timeout: 60_000, maxRetries: 0 };
  return {
    async plan(messages, requireTool) {
      const result = await client.chat.completions.create(
        {
          model,
          messages,
          tools,
          tool_choice: requireTool ? 'required' : 'auto',
          parallel_tool_calls: false,
          max_completion_tokens: 4000,
        },
        requestOptions
      );
      const message = result.choices[0]?.message;
      if (!message) throw new Error('Chat provider returned no message.');
      return message;
    },
    async stream(messages) {
      const result = await client.chat.completions.create(
        {
          model,
          messages,
          stream: true,
          max_completion_tokens: 5000,
        },
        requestOptions
      );
      return (async function* () {
        let emitted = false;
        for await (const chunk of result) {
          const content = chunk.choices[0]?.delta?.content;
          if (content) {
            emitted = true;
            yield content;
          }
        }
        if (!emitted) throw new Error('Chat provider returned an empty reply.');
      })();
    },
  };
}

// ---------------------------------------------------------------------------
// Claude. The runners (and OpenRouter) speak Chat Completions, so this turns
// their messages and tools into Claude's on each call and its reply back.
// ---------------------------------------------------------------------------

type ClaudeMessage = Anthropic.Beta.BetaMessageParam;

function textOf(content: ChatCompletionMessageParam['content']): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => ('text' in part ? part.text : '')).join('');
}

/** A stored tool call's arguments as the object Claude wants back; `{}` when they aren't one. */
function toolInput(args: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(args);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // The runner has already answered such a call with an error result
  }
  return {};
}

/**
 * System messages before the conversation are the system prompt; later ones
 * (the runner's instruction at the end of each request) stay in place as
 * system messages. The model's thinking isn't carried from one planning round
 * to the next: the runner moves that instruction each round, and Claude accepts
 * thinking back only when nothing before it has changed.
 *
 * Claude refuses a few shapes the routes let through (a 400, which would send
 * every such chat to the fallback): a conversation that opens with the
 * assistant, and a turn with no text. Those are dropped or given a stand-in.
 */
export function toClaudeMessages(messages: ChatCompletionMessageParam[]): {
  system: string;
  messages: ClaudeMessage[];
} {
  let system = '';
  const converted: ClaudeMessage[] = [];
  for (const message of messages) {
    if (message.role === 'system' || message.role === 'developer') {
      const text = textOf(message.content);
      const last = converted[converted.length - 1];
      if (!text) continue;
      if (!last) system = system ? `${system}\n\n${text}` : text;
      else if (last.role === 'system' && typeof last.content === 'string') {
        last.content = `${last.content}\n\n${text}`;
      } else converted.push({ role: 'system', content: text });
    } else if (message.role === 'user') {
      converted.push({ role: 'user', content: textOf(message.content).trim() || '(no text)' });
    } else if (message.role === 'assistant') {
      // The conversation has to open with the user
      if (converted.length === 0) continue;
      const text = textOf(message.content);
      const content: Anthropic.Beta.BetaContentBlockParam[] = text.trim()
        ? [{ type: 'text', text }]
        : [];
      for (const call of message.tool_calls ?? []) {
        if (call.type !== 'function') continue;
        content.push({
          type: 'tool_use',
          id: call.id,
          name: call.function.name,
          input: toolInput(call.function.arguments),
        });
      }
      // An empty assistant turn (a blank earlier reply) is a 400
      if (content.length > 0) converted.push({ role: 'assistant', content });
    } else if (message.role === 'tool') {
      const result: Anthropic.Beta.BetaToolResultBlockParam = {
        type: 'tool_result',
        tool_use_id: message.tool_call_id,
        content: textOf(message.content),
      };
      // Every result of one assistant turn goes back in a single user message
      const last = converted[converted.length - 1];
      if (
        last?.role === 'user' &&
        Array.isArray(last.content) &&
        last.content.every((block) => block.type === 'tool_result')
      ) {
        last.content.push(result);
      } else {
        converted.push({ role: 'user', content: [result] });
      }
    }
  }
  return { system, messages: converted };
}

/**
 * The same schemas, but not strict: Claude's strict mode allows 16 nullable
 * parameters across a request's tools and the search tools have more (a 400).
 * The tool sessions validate every argument themselves. The last tool marks
 * the tools for caching.
 */
function toClaudeTools(tools: ChatCompletionTool[]): Anthropic.Beta.BetaTool[] {
  const functions = tools.flatMap((tool) => (tool.type === 'function' ? [tool.function] : []));
  return functions.map((fn, index) => ({
    name: fn.name,
    description: fn.description,
    input_schema: fn.parameters as Anthropic.Beta.BetaTool.InputSchema,
    ...(index === functions.length - 1 ? { cache_control: { type: 'ephemeral' as const } } : {}),
  }));
}

/** Claude can't be forced to call a tool, so a plan that must call one is asked once more. */
const TOOL_REQUIRED =
  'No tool has been called yet in this turn, and this step requires one. Call a tool now; do not reply with text.';

/** A system message has to follow a user turn, so it joins the runner's own when that is last. */
function withToolRequired(messages: ClaudeMessage[]): ClaudeMessage[] {
  const last = messages[messages.length - 1];
  if (last?.role === 'system' && typeof last.content === 'string') {
    return [
      ...messages.slice(0, -1),
      { role: 'system', content: `${last.content}\n\n${TOOL_REQUIRED}` },
    ];
  }
  return [...messages, { role: 'system', content: TOOL_REQUIRED }];
}

function createClaudeChatModel(signal: AbortSignal, chatTools: ChatCompletionTool[]): ChatModel {
  const client = getClaudeClient();
  if (!client) throw new Error('Chat provider is not configured.');
  const tools = toClaudeTools(chatTools);
  const requestOptions = { signal, timeout: 60_000, maxRetries: 0 };
  const request = (input: ChatCompletionMessageParam[]) => {
    const { system, messages } = toClaudeMessages(input);
    return {
      model: getClaudeModel(),
      ...(system
        ? {
            system: [
              {
                type: 'text' as const,
                text: system,
                cache_control: { type: 'ephemeral' as const },
              },
            ],
          }
        : {}),
      messages,
      tools,
      // Anthropic's starting point for chat: at low the model skips thinking on simple requests
      output_config: { effort: 'low' as const },
      ...CLAUDE_REFUSAL_FALLBACK,
    };
  };

  async function planOnce(params: ReturnType<typeof request>): Promise<ChatCompletionMessage> {
    const message = await client!.beta.messages.create(
      {
        ...params,
        max_tokens: 8000,
        tool_choice: { type: 'auto', disable_parallel_tool_use: true },
      },
      requestOptions
    );
    if (message.stop_reason === 'refusal') throw new Error('Claude declined the request.');
    // A tool call cut off by the cap can still parse, as part of its arguments
    if (message.stop_reason === 'max_tokens') throw new Error('Claude ran out of tokens.');
    const calls = message.content.flatMap((block) =>
      block.type === 'tool_use'
        ? [
            {
              id: block.id,
              type: 'function' as const,
              function: { name: block.name, arguments: JSON.stringify(block.input) },
            },
          ]
        : []
    );
    return {
      role: 'assistant',
      content: claudeText(message) || null,
      refusal: null,
      ...(calls.length > 0 ? { tool_calls: calls } : {}),
    };
  }

  return {
    async plan(messages, requireTool) {
      const params = request(messages);
      const first = await planOnce(params);
      if (!requireTool || first.tool_calls?.length) return first;
      const second = await planOnce({ ...params, messages: withToolRequired(params.messages) });
      // Thrown so the route tries the fallback, which can be made to call one
      if (!second.tool_calls?.length) throw new Error('Claude did not call a tool.');
      return second;
    },
    // The request starts here; both runners read the stream at once, which is what
    // hands them an error from before the first token (the cue to try the fallback).
    // eslint-disable-next-line @typescript-eslint/require-await -- nothing to wait for
    async stream(messages) {
      const stream = client.beta.messages.stream(
        // The history holds tool calls, so the tools must be declared; none may be called now
        { ...request(messages), max_tokens: 8000, tool_choice: { type: 'none' } },
        requestOptions
      );
      return (async function* () {
        let emitted = false;
        for await (const event of stream) {
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            emitted = true;
            yield event.delta.text;
          }
        }
        const { stop_reason } = await stream.finalMessage();
        if (stop_reason === 'refusal') throw new Error('Claude declined the request.');
        // After tokens, both routes tell the reader the answer was cut off
        if (stop_reason !== 'end_turn') throw new Error(`Claude stopped early (${stop_reason}).`);
        if (!emitted) throw new Error(`Chat provider returned an empty reply (${stop_reason}).`);
      })();
    },
  };
}
