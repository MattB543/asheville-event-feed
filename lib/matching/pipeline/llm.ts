import { chatCompletion, isOpenRouterEnabled, parseJsonFromModel } from '@/lib/ai/provider-clients';

interface JsonCallOptions {
  systemPrompt: string;
  userPrompt: string;
  /** Room for the answer; thinking gets its own allowance on top */
  maxCompletionTokens?: number;
  maxRetries?: number;
}

/** What the model may spend thinking before the answer, on top of the answer's own cap. */
const THINKING_ALLOWANCE = 8000;

export async function callModelJson<T>(options: JsonCallOptions): Promise<T> {
  if (!isOpenRouterEnabled()) {
    throw new Error('OpenRouter API is not configured (OPENROUTER_API_KEY)');
  }

  const response = await chatCompletion(options.systemPrompt, options.userPrompt, {
    maxTokens: (options.maxCompletionTokens ?? 4000) + THINKING_ALLOWANCE,
    jsonMode: true,
    maxRetries: options.maxRetries ?? 3,
  });
  if (!response?.content.trim()) {
    throw new Error(`OpenRouter returned empty content (finish_reason=${response?.finishReason})`);
  }

  const parsed = parseJsonFromModel<T>(response.content, 'object');
  if (parsed === null) {
    throw new Error('No JSON object found in model response');
  }
  return parsed;
}
