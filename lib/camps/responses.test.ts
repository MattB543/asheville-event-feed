import { afterEach, describe, expect, it, vi } from 'vitest';
import sailingClub from '@/data/camps/extractions/asheville-sailing-club.json';
import { EXTRACTION_SCHEMA } from './extractionSchema';
import { conformToSchema, createResponse } from './responses';

const schema = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    kind: { type: 'string', enum: ['day', 'overnight'] },
    price: { type: ['number', 'null'] },
    // How the extraction schema writes "this object or null"
    ages: {
      anyOf: [
        {
          type: 'object',
          properties: { min: { type: 'integer' }, max: { type: ['integer', 'null'] } },
          required: ['min', 'max'],
          additionalProperties: false,
        },
        { type: 'null' },
      ],
    },
    sessions: {
      type: 'array',
      items: {
        type: 'object',
        properties: { start: { type: 'string' }, note: { type: ['string', 'null'] } },
        required: ['start', 'note'],
        additionalProperties: false,
      },
    },
  },
  required: ['name', 'kind', 'price', 'ages', 'sessions'],
  additionalProperties: false,
};

function conform(value: unknown) {
  const problems: string[] = [];
  return { value: conformToSchema(value, schema, '$', problems), problems };
}

describe('conformToSchema', () => {
  it('passes a reply that fits', () => {
    const reply = {
      name: 'A',
      kind: 'day',
      price: 10,
      ages: { min: 5, max: null },
      sessions: [{ start: 'x', note: null }],
    };
    expect(conform(reply)).toEqual({ value: reply, problems: [] });
    expect(conform({ ...reply, ages: null }).problems).toEqual([]);
  });

  it('fills a missing nullable property and drops one the schema does not list', () => {
    const { value, problems } = conform({
      name: 'A',
      kind: 'day',
      extra: true,
      sessions: [{ start: 'x', also: 1 }],
    });
    expect(problems).toEqual([]);
    expect(value).toEqual({
      name: 'A',
      kind: 'day',
      price: null,
      ages: null,
      sessions: [{ start: 'x', note: null }],
    });
  });

  it('checks inside an anyOf, and fills what is missing there', () => {
    const base = { name: 'A', kind: 'day', price: null, sessions: [] };
    expect(conform({ ...base, ages: { min: 5 } }).value).toMatchObject({
      ages: { min: 5, max: null },
    });
    expect(conform({ ...base, ages: '5-10' }).problems).toEqual(['$.ages: expected object']);
    expect(conform({ ...base, ages: { max: 10 } }).problems).toEqual(['$.ages.min: missing']);
  });

  it('passes a stored extraction through the real schema unchanged', () => {
    const problems: string[] = [];
    const result = conformToSchema(sailingClub.extraction, EXTRACTION_SCHEMA, '$', problems);
    expect(problems).toEqual([]);
    expect(result).toEqual(sailingClub.extraction);
  });

  it('reports a wrong type, a value outside the enum and a missing required property', () => {
    const { problems } = conform({ kind: 'weekend', price: '10', sessions: [{ note: null }] });
    expect(problems).toEqual([
      '$.name: missing',
      '$.kind: "weekend" is not an allowed value',
      '$.price: expected number or null',
      '$.sessions[0].start: missing',
    ]);
  });
});

describe('OpenRouter camps web tools', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function mockTools(status: string) {
    vi.stubEnv('OPENROUTER_API_KEY', 'test');
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        model: 'deepseek/deepseek-v4.1-flash-1214',
        status: 'completed',
        usage: {
          input_tokens: 25,
          cost: 0.008,
          input_tokens_details: { cached_tokens: 5 },
          output_tokens: 12,
          output_tokens_details: { reasoning_tokens: 3 },
        },
        output: [
          { type: 'message', content: [{ type: 'output_text', text: 'Looking this up' }] },
          {
            type: 'openrouter:web_search',
            status,
            action: { type: 'search', query: 'camp dates' },
          },
          { type: 'openrouter:web_fetch', status, url: 'https://example.org' },
          {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text: '{"name":"A","kind":"day","sessions":[]}',
                annotations: [{ type: 'url_citation', url: 'https://example.org', title: 'A' }],
              },
            ],
          },
        ],
      })
    );
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  const request = { input: 'find a camp', webSearch: true, jsonSchema: { name: 'camp', schema } };
  it('keeps lookup limits, records citations, and validates only the final answer', async () => {
    const fetch = mockTools('completed');
    const result = await createResponse(request);
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/responses');
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: 'deepseek/deepseek-v4.1-flash-1214',
      max_tool_calls: 25,
      tools: [
        { type: 'openrouter:web_search', parameters: { max_uses: 15 } },
        { type: 'openrouter:web_fetch', parameters: { max_uses: 10, max_content_tokens: 20000 } },
      ],
      text: { format: { type: 'json_schema', name: 'camp', strict: true, schema } },
    });
    expect((JSON.parse(init.body as string) as { instructions: string }).instructions).toContain(
      JSON.stringify(schema)
    );
    expect(result).toMatchObject({
      status: 'completed',
      searches: ['camp dates', 'open https://example.org'],
      citations: [{ url: 'https://example.org', title: 'A' }],
      usage: { inputTokens: 25, cachedInputTokens: 5, outputTokens: 12, reasoningTokens: 3 },
    });
    expect(JSON.parse(result.text)).toEqual({
      name: 'A',
      kind: 'day',
      price: null,
      ages: null,
      sessions: [],
    });
  });

  it('rejects a valid-looking extraction when all web tools failed', async () => {
    const fetch = mockTools('failed');
    const onUsage = vi.fn();
    const reply = await createResponse({ ...request, lookupLimit: 2, onUsage });
    expect(reply.status).toBe('incomplete:web_tools (failed)');
    const [, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({
      max_tool_calls: 4,
      tools: [{ parameters: { max_uses: 2 } }, { parameters: { max_uses: 2 } }],
    });
    expect(onUsage).toHaveBeenCalledWith({
      model: reply.model,
      usage: reply.usage,
      searches: 1,
      fetches: 1,
      cost: 0.008,
    });
  });
});
