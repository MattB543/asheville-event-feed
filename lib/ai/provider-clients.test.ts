import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chatCompletion,
  visionChatCompletion,
  isModelUnavailableError,
  wellFormedJsonBody,
} from './provider-clients';

/** The `system` text of a request body. */
function systemOf(body: string): string {
  return (JSON.parse(body) as { system: string }).system;
}

describe('wellFormedJsonBody', () => {
  it('replaces the half emoji a slice leaves behind', () => {
    const body = JSON.stringify({ system: 'Bluegrass is back 🎵'.slice(0, -1), max_tokens: 100 });
    expect(body).toContain('\\ud83c');

    const fixed = wellFormedJsonBody(body);
    expect(fixed).not.toMatch(/\\ud[89a-f]/i);
    expect(systemOf(fixed)).toBe('Bluegrass is back \uFFFD');
  });

  it('reaches text nested in messages', () => {
    const body = JSON.stringify({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Tea 🫖'.slice(0, -1) }] }],
    });
    expect(wellFormedJsonBody(body)).toContain('"text":"Tea \uFFFD"');
  });

  it('replaces a second half with no first half', () => {
    const body = JSON.stringify({ system: '🎵 music'.slice(1) });
    expect(systemOf(wellFormedJsonBody(body))).toBe('\uFFFD music');
  });

  it('returns a body with whole emoji as it came', () => {
    const body = JSON.stringify({ system: 'Tea 🫖 and books 📚', max_tokens: 100 });
    expect(wellFormedJsonBody(body)).toBe(body);
  });

  it('keeps text that only looks like an escape', () => {
    const text = 'the escape \\ud83c is written out here';
    expect(systemOf(wellFormedJsonBody(JSON.stringify({ system: text })))).toBe(text);
  });
});

it("stops and doesn't retry once the caller's signal aborts", async () => {
  vi.stubEnv('OPENROUTER_API_KEY', 'test');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const caller = new AbortController();
  const fetch = vi.fn((_url: unknown, init?: RequestInit) => {
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      caller.abort();
    });
  });
  vi.stubGlobal('fetch', fetch);
  await expect(chatCompletion('', 'hi', { signal: caller.signal })).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function completion(content: string, finish_reason = 'stop') {
  return Response.json({
    choices: [{ message: { role: 'assistant', content }, finish_reason }],
    usage: { prompt_tokens: 11, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 3 } },
  });
}

describe('OpenRouter completions', () => {
  it('does not call a provider without an OpenRouter key', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', undefined);
    vi.stubEnv('OPENAI_API_KEY', 'unrelated');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await chatCompletion('system', 'test')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends schema and reasoning settings to the pinned model, and counts cached input once', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test');
    const fetch = vi.fn().mockResolvedValue(completion('{"ok":true}'));
    vi.stubGlobal('fetch', fetch);
    const schema = {
      type: 'object',
      properties: { ok: { type: 'boolean' } },
      required: ['ok'],
      additionalProperties: false,
    };
    const result = await chatCompletion('system', 'test', {
      jsonSchema: schema,
      effort: 'high',
      maxTokens: 200,
    });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer test');
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: 'deepseek/deepseek-v4.1-flash-1214',
      max_tokens: 200,
      reasoning_effort: 'high',
      response_format: { type: 'json_schema', json_schema: { strict: true, schema } },
    });
    expect(result).toEqual({
      content: '{"ok":true}',
      finishReason: 'stop',
      usage: { inputTokens: 11, outputTokens: 4, totalTokens: 15 },
    });
  });

  it('retries malformed JSON once and totals both attempts', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('OPENROUTER_API_KEY', 'test');
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(completion('bad'))
      .mockResolvedValueOnce(completion('{}'));
    vi.stubGlobal('fetch', fetch);
    const reply = chatCompletion('system', 'test', { jsonMode: true });
    await vi.advanceTimersByTimeAsync(2500);
    expect((await reply)?.usage.totalTokens).toBe(30);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse((fetch.mock.calls[0][1] as { body: string }).body)).toMatchObject({
      response_format: { type: 'json_object' },
    });
  });

  it('keeps image data URLs and text together in the user message', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test');
    const fetch = vi.fn().mockResolvedValue(completion('red'));
    vi.stubGlobal('fetch', fetch);
    const url = 'data:image/png;base64,YQ==';
    await visionChatCompletion('Read the picture', 'Which color?', [url]);
    expect(JSON.parse((fetch.mock.calls[0][1] as { body: string }).body)).toMatchObject({
      messages: [
        { role: 'system' },
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url } },
            { type: 'text', text: 'Which color?' },
          ],
        },
      ],
    });
  });

  it.each(['length', 'content_filter'])(
    'does not retry a %s finish as malformed JSON',
    async (finish) => {
      vi.stubEnv('OPENROUTER_API_KEY', 'test');
      const fetch = vi.fn().mockResolvedValue(completion('', finish));
      vi.stubGlobal('fetch', fetch);
      expect((await chatCompletion('system', 'test', { jsonMode: true }))?.finishReason).toBe(
        finish
      );
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  );

  it('treats an in-band credit error as an outage without retrying', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test');
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ error: { code: 402, message: 'Insufficient credits' } }));
    vi.stubGlobal('fetch', fetch);
    const error: unknown = await chatCompletion('system', 'test').catch((err: unknown) => err);
    expect(error).toMatchObject({ status: 402 });
    expect(isModelUnavailableError(error)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
