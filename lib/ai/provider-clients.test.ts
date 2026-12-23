import { describe, expect, it, vi } from 'vitest';
import { claudeChatCompletion, wellFormedJsonBody } from './provider-clients';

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
  vi.stubEnv('CLAUDE_API_KEY', 'test');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const caller = new AbortController();
  const fetch = vi.fn((_url: unknown, init?: RequestInit) => {
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      caller.abort();
    });
  });
  vi.stubGlobal('fetch', fetch);
  await expect(claudeChatCompletion('', 'hi', { signal: caller.signal })).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
