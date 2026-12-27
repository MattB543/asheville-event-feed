import { chatCompletion } from '@/lib/ai/provider-clients';

/** OpenRouter's "• " lines for a Slack post, or null when it gives none */
export async function askForBullets(system: string, prompt: string): Promise<string | null> {
  // A few lines take seconds; short tries keep the webhook inside its limit
  const reply = await chatCompletion(system, prompt, {
    maxTokens: 4000,
    timeoutMs: 30_000,
    maxRetries: 2,
  });
  const lines = reply?.content
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('•'));
  return lines?.length ? lines.join('\n') : null;
}
