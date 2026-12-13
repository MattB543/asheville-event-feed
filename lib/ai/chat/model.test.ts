import { describe, expect, it } from 'vitest';
import { toClaudeMessages } from './model';

describe('toClaudeMessages', () => {
  it('keeps the runner shape: system prompt, turns, tool results, a closing instruction', () => {
    const { system, messages } = toClaudeMessages([
      { role: 'system', content: 'PROMPT' },
      { role: 'user', content: 'jazz tonight?' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'a',
            type: 'function',
            function: { name: 'search_events', arguments: '{"q":"jazz"}' },
          },
          { id: 'b', type: 'function', function: { name: 'search_events', arguments: 'not json' } },
        ],
      },
      { role: 'tool', tool_call_id: 'a', content: '{"events":[]}' },
      { role: 'tool', tool_call_id: 'b', content: '{"error":"bad arguments"}' },
      { role: 'system', content: 'Now answer.' },
    ]);
    expect(system).toBe('PROMPT');
    expect(messages).toEqual([
      { role: 'user', content: 'jazz tonight?' },
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'a', name: 'search_events', input: { q: 'jazz' } },
          { type: 'tool_use', id: 'b', name: 'search_events', input: {} },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'a', content: '{"events":[]}' },
          { type: 'tool_result', tool_use_id: 'b', content: '{"error":"bad arguments"}' },
        ],
      },
      { role: 'system', content: 'Now answer.' },
    ]);
  });

  it('drops what Claude refuses: an opening assistant turn, empty turns, an empty system prompt', () => {
    const { system, messages } = toClaudeMessages([
      { role: 'assistant', content: 'Hi! Ask me about events.' },
      { role: 'user', content: '' },
      { role: 'assistant', content: '  ' },
      { role: 'user', content: 'anything free?' },
      { role: 'system', content: 'One.' },
      { role: 'system', content: 'Two.' },
    ]);
    expect(system).toBe('');
    expect(messages).toEqual([
      { role: 'user', content: '(no text)' },
      { role: 'user', content: 'anything free?' },
      { role: 'system', content: 'One.\n\nTwo.' },
    ]);
  });
});
