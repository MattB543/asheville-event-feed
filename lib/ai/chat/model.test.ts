import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChatModel } from './model';

vi.mock('./tools', () => ({ CHAT_TOOLS: [] }));

const messages = [{ role: 'user' as const, content: 'Jazz tonight?' }];
const signal = new AbortController().signal;

function mockStream(chunks: unknown[]) {
  const body = chunks
    .map((chunk) => 'data: ' + JSON.stringify({ choices: [chunk] }) + '\n\n')
    .join('');
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(
      new Response(body + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
    )
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('OpenRouter chat', () => {
  beforeEach(() => {
    vi.stubEnv('OPENROUTER_API_KEY', 'offline');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('sends tool results in order and streams just the answer', async () => {
    const fetch = mockStream([
      { delta: { reasoning: 'internal' } },
      { delta: { content: 'Try ' } },
      { delta: { content: 'jazz.' }, finish_reason: 'stop' },
    ]);
    const history = [
      ...messages,
      {
        role: 'assistant' as const,
        content: null,
        tool_calls: [
          {
            id: 'a',
            type: 'function' as const,
            function: { name: 'search_events', arguments: '{}' },
          },
        ],
      },
      { role: 'tool' as const, tool_call_id: 'a', content: '{"events":[]}' },
      { role: 'system' as const, content: 'Now answer.' },
    ];
    const tokens = await createChatModel(signal).stream(history);
    let answer = '';
    for await (const token of tokens) answer += token;
    expect(answer).toBe('Try jazz.');
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: 'deepseek/deepseek-v4.1-flash-1214',
      stream: true,
      messages: history,
    });
  });

  it('reports a cut-off answer even after the first token', async () => {
    mockStream([{ delta: { content: 'Partial' } }, { delta: {}, finish_reason: 'length' }]);
    const stream = await createChatModel(signal).stream(messages);
    const iterator = stream[Symbol.asyncIterator]();
    expect((await iterator.next()).value).toBe('Partial');
    await expect(iterator.next()).rejects.toThrow('length');
  });

  it('rejects a planning reply that skipped the required lookup', async () => {
    const choice = { message: { role: 'assistant', content: 'READY' }, finish_reason: 'stop' };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ choices: [choice] })));
    await expect(createChatModel(signal).plan(messages, true)).rejects.toThrow('required tool');
  });
});
