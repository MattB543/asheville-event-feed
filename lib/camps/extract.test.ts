import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampCard, Provider, ProviderExtraction } from './contract';
import {
  askAboutMissing,
  combineRuns,
  extractionInput,
  leftOut,
  type ExtractionRun,
  type SourceBundle,
} from './extract';
import type { PageTextFetcher } from './fetchPageText';
import { createResponse, type ResponsesResult } from './responses';

vi.mock('./responses', () => ({ createResponse: vi.fn() }));
const model = vi.mocked(createResponse);

const provider = { key: 'soar', name: 'SOAR', urls: [], area: null } as unknown as Provider;
const card = (name: string, description = ''): CampCard =>
  ({
    name,
    description,
    season: { start: null, end: null },
    sites: [],
    sessions: [],
    registration: [],
  }) as unknown as CampCard;
const extraction = (
  cards: string[],
  excluded: string[] = [],
  description = ''
): ProviderExtraction => ({
  provider_name: 'SOAR',
  website_url: null,
  notes: null,
  excluded: excluded.map((name) => ({ name, reason: 'no longer offered' })),
  cards: cards.map((name) => card(name, description)),
});
const response = (text = ''): ResponsesResult => ({
  text,
  citations: [],
  searches: ['soar camps'],
  usage: { inputTokens: 10, cachedInputTokens: 5, outputTokens: 2, reasoningTokens: 1 },
  status: 'completed',
  ms: 100,
  model: 'claude',
});
const run = (value: ProviderExtraction): ExtractionRun => ({
  extraction: value,
  response: { ...response(), attempts: 1 },
  bundle: [],
  sourceLines: [],
});
const names = (value: ExtractionRun) => value.extraction.cards.map((c) => c.name);

describe('leftOut', () => {
  it('lists the programs with neither a card nor a reason', () => {
    expect(
      leftOut(
        ['Adventure Camp', 'Art & Clay', 'Kayak Camp'],
        extraction(['Art and Clay'], ['Kayak camp'])
      )
    ).toEqual(['Adventure Camp']);
  });
});

describe('extractionInput', () => {
  it('names the programs only when asking again', () => {
    expect(extractionInput(provider, [], ['Kayak Camp'])).not.toContain('ASKED AGAIN');
    expect(extractionInput(provider, [], ['Kayak Camp'], [], ['Kayak Camp'])).toMatch(
      /ASKED AGAIN[^]*\n- Kayak Camp\n/
    );
  });
});

describe('combineRuns', () => {
  it('takes a known program from whichever reply has it', () => {
    const combined = combineRuns(
      run(extraction(['A', 'B', 'C'], [], 'first')),
      run(extraction(['C', 'D'], [], 'second')),
      ['A', 'B', 'C', 'D']
    );
    expect(names(combined)).toEqual(['A', 'B', 'C', 'D']);
    expect(combined.extraction.cards[2].description).toBe('first');
  });

  it("doesn't mix the two replies' new programs, which may be one under two names", () => {
    const combined = combineRuns(
      run(extraction(['A', 'Robot Camp'])),
      run(extraction(['A', 'B', 'Robotics Camp'])),
      ['A', 'B']
    );
    expect(names(combined)).toEqual(['A', 'B', 'Robotics Camp']);
  });

  it('keeps a program one reply has and the other excludes, and both replies reasons', () => {
    const combined = combineRuns(
      run(extraction(['A', 'B'], ['C'])),
      run(extraction(['A'], ['B', 'D'])),
      ['A', 'B', 'C', 'D']
    );
    expect(names(combined)).toEqual(['A', 'B']);
    expect(combined.extraction.excluded.map((entry) => entry.name)).toEqual(['C', 'D']);
  });

  it('adds up what the two calls used', () => {
    const { response: total } = combineRuns(run(extraction([])), run(extraction(['A'])), ['A']);
    expect(total).toMatchObject({ attempts: 2, ms: 200, usage: { inputTokens: 20 } });
    expect(total.searches).toHaveLength(2);
  });
});

describe('askAboutMissing', () => {
  const bundle: SourceBundle = { pages: [], log: [], lines: [] };
  const options = { fetcher: {} as PageTextFetcher, bundle };
  const ask = (first: ExtractionRun, programs: string[], how: typeof options | null = options) =>
    askAboutMissing(first, programs, provider, '2026-12-21', how);
  beforeEach(() => {
    model.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('asks nothing when every program has a card', async () => {
    const first = run(extraction(['A', 'B'], ['Swim lessons']));
    expect(await ask(first, ['A', 'B'])).toBe(first);
    expect(model).not.toHaveBeenCalled();
  });

  it('asks once, by name, and fills in what the first reply missed', async () => {
    model.mockResolvedValue(response(JSON.stringify(extraction(['A', 'B'], ['C']))));
    const combined = await ask(run(extraction([])), ['A', 'B', 'C', 'D']);
    expect(model).toHaveBeenCalledTimes(1);
    expect(model.mock.calls[0][0].input).toContain('- D');
    expect(names(combined)).toEqual(['A', 'B']);
    expect(leftOut(['A', 'B', 'C', 'D'], combined.extraction)).toEqual(['D']);
  });

  it('counts an exclusion only when the second reply repeats it', async () => {
    model.mockResolvedValue(response(JSON.stringify(extraction(['A'], ['B']))));
    const first = run(extraction(['A'], ['B', 'C', 'Swim lessons']));
    const combined = await ask(first, ['A', 'B', 'C']);
    expect(leftOut(['A', 'B', 'C'], combined.extraction)).toEqual(['C']);
    expect(combined.extraction.excluded.map((entry) => entry.name).sort()).toEqual([
      'B',
      'Swim lessons',
    ]);
  });

  it('keeps the first cards, without their exclusions, when it cannot ask', async () => {
    const first = run(extraction(['A'], ['B', 'Swim lessons']));
    model.mockRejectedValue(new Error('timed out'));
    for (const how of [options, null]) {
      const result = await ask(first, ['A', 'B'], how);
      expect(names(result)).toEqual(['A']);
      expect(result.extraction.excluded.map((entry) => entry.name)).toEqual(['Swim lessons']);
    }
    expect(model).toHaveBeenCalledTimes(1);
  });
});
