import { claudeChatCompletion } from '@/lib/ai/provider-clients';

/** Claude's "• " lines for a Slack post, or null when it gives none */
export async function askForBullets(system: string, prompt: string): Promise<string | null> {
  const reply = await claudeChatCompletion(system, prompt, { maxTokens: 4000 });
  const lines = reply?.content
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('•'));
  return lines?.length ? lines.join('\n') : null;
}
