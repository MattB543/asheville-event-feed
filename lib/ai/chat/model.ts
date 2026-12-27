import type { ChatCompletionTool } from 'openai/resources/chat/completions';
import { checkRouterError, getOpenRouterClient, OPENROUTER_MODEL } from '@/lib/ai/provider-clients';
import { CHAT_TOOLS } from './tools';
import type { ChatModel } from './runner';

interface ChatModelOptions {
  tools?: ChatCompletionTool[];
  title?: string;
}

/** The camps chat supplies its own tools and title. */
export function createChatModel(
  signal: AbortSignal,
  { tools = CHAT_TOOLS, title = 'AVL GO Event Finder' }: ChatModelOptions = {}
): ChatModel {
  const client = getOpenRouterClient();
  if (!client) throw new Error('OpenRouter is not configured.');
  const requestOptions = { signal, timeout: 60_000, headers: { 'X-Title': title } };
  return {
    async plan(messages, requireTool) {
      const result = await client.chat.completions.create(
        {
          model: OPENROUTER_MODEL,
          messages,
          tools,
          tool_choice: requireTool ? 'required' : 'auto',
          parallel_tool_calls: false,
          reasoning_effort: 'low',
          max_tokens: 4000,
        },
        requestOptions
      );
      checkRouterError(result);
      const choice = result.choices?.[0];
      checkRouterError(choice);
      if (
        !choice?.message ||
        choice.message.refusal ||
        !['stop', 'tool_calls'].includes(choice.finish_reason)
      ) {
        throw new Error(`OpenRouter could not complete the plan (${choice?.finish_reason}).`);
      }
      if (requireTool && !choice.message.tool_calls?.length)
        throw new Error('OpenRouter did not call a required tool.');
      return choice.message;
    },
    async stream(messages) {
      const result = await client.chat.completions.create(
        {
          model: OPENROUTER_MODEL,
          messages,
          stream: true,
          reasoning_effort: 'low',
          max_tokens: 5000,
        },
        requestOptions
      );
      return (async function* () {
        let emitted = false;
        let finished = false;
        for await (const chunk of result) {
          checkRouterError(chunk);
          const choice = chunk.choices?.[0];
          checkRouterError(choice);
          const content = choice?.delta?.content;
          if (content) {
            emitted = true;
            yield content;
          }
          if (choice?.finish_reason) {
            if (choice.finish_reason !== 'stop')
              throw new Error(`OpenRouter stopped early (${choice.finish_reason}).`);
            finished = true;
          }
        }
        if (!finished || !emitted)
          throw new Error('OpenRouter returned an incomplete or empty reply.');
      })();
    },
  };
}
