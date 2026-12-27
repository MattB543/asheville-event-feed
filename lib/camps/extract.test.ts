import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampCard, Provider, ProviderExtraction } from './contract';
import {
  askAboutMissing,
  combineRuns,
  extractionInput,
  withoutCard,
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
    type: 'day',
    camp_page_url: 'https://soar.example/camps',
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
  excluded: excluded.map((name) => ({ name, reason: 'Gone: no longer offered' })),
  cards: cards.map((name) => card(name, description)),
});
const response = (text = ''): ResponsesResult => ({
  text,
  citations: [],
  searches: ['soar camps'],
  usage: { inputTokens: 10, cachedInputTokens: 5, outputTokens: 2, reasoningTokens: 1 },
  status: 'completed',
  ms: 100,
  model: 'deepseek/deepseek-v4.1-flash-1214',
});
const run = (value: ProviderExtraction): ExtractionRun => ({
  extraction: value,
  response: { ...response(), attempts: 1 },
  bundle: [],
  sourceLines: [],
});
const names = (value: ExtractionRun) => value.extraction.cards.map((c) => c.name);

describe('withoutCard', () => {
  it('compares names the way camp keys do, whatever is excluded', () => {
    expect(
      withoutCard(
        ['Adventure Camp', 'Art & Clay', 'Kayak Camp'],
        extraction(['Art and Clay'], ['Kayak Camp'])
      )
    ).toEqual(['Adventure Camp', 'Kayak Camp']);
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
  it("takes a program from whichever reply has it, and the first reply's facts for both", () => {
    const combined = combineRuns(
      run(extraction(['A', 'B', 'C'], [], 'first')),
      run(extraction(['C', 'D'], [], 'second')),
      ['A', 'B', 'C', 'D']
    );
    expect(names(combined)).toEqual(['A', 'B', 'C', 'D']);
    expect(combined.extraction.cards.map((c) => c.description)).toEqual([
      'first',
      'first',
      'first',
      'second',
    ]);
  });

  it('leaves out a new name that is really a known program the other reply has', () => {
    const combined = combineRuns(
      run(extraction(['A', 'Summer Kayak Camp', 'Brevvard Camp'])),
      run(extraction(['Kayak Camp', 'Brevard Camp', 'Pottery Camp'])),
      ['A', 'Kayak Camp', 'Brevard Camp']
    );
    expect(names(combined)).toEqual(['A', 'Kayak Camp', 'Brevard Camp', 'Pottery Camp']);
  });

  it('keeps a new program of another type or page beside the known one it sounds like', () => {
    const [day, overnight] = [
      extraction(['Equestrian Day Camp']),
      extraction(['Equestrian']),
    ] as const;
    day.cards[0].type = 'day';
    overnight.cards[0].type = 'overnight';
    const combined = combineRuns(run(day), run(overnight), ['Equestrian']);
    expect(names(combined)).toEqual(['Equestrian Day Camp', 'Equestrian']);
    overnight.cards[0].type = 'day';
    overnight.cards[0].camp_page_url = null;
    expect(names(combineRuns(run(day), run(overnight), ['Equestrian']))).toHaveLength(2);
  });

  it('keeps a new program only the first reply has', () => {
    const combined = combineRuns(
      run(extraction(['Junior Camp', 'Pottery Camp'])),
      run(extraction(['Senior Camp'])),
      ['Junior Camp', 'Senior Camp']
    );
    expect(names(combined)).toEqual(['Junior Camp', 'Pottery Camp', 'Senior Camp']);
  });

  it('lists a program once when the second reply misspells it', () => {
    const combined = combineRuns(
      run(extraction(['Brevard Distance Runners Camp'])),
      run(extraction(['Kayak Camp', 'Brevvard Distance Runners Camp'])),
      ['Brevard Distance Runners Camp', 'Kayak Camp']
    );
    expect(names(combined)).toEqual(['Brevard Distance Runners Camp', 'Kayak Camp']);
  });

  it('keeps the whole first reply when the second has no cards', () => {
    const combined = combineRuns(run(extraction(['A', 'New Camp'])), run(extraction([], ['B'])), [
      'A',
      'B',
    ]);
    expect(names(combined)).toEqual(['A', 'New Camp']);
    expect(combined.extraction.excluded.map((entry) => entry.name)).toEqual(['B']);
  });

  it('keeps a program one reply has and the other excludes, and both replies reasons', () => {
    const combined = combineRuns(
      run(extraction(['A', 'B'], ['C'])),
      run(extraction(['A'], ['B', 'D'])),
      ['A', 'B', 'C', 'D']
    );
    expect(names(combined)).toEqual(['A', 'B']);
    expect(combined.extraction.excluded.map((entry) => entry.name)).toEqual(['D', 'C']);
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
  const ask = (first: ExtractionRun, missing: string[]) =>
    askAboutMissing(first, missing, provider, '2026-12-21', options);
  beforeEach(() => {
    model.mockReset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('asks once, by name, and fills in what the first reply missed', async () => {
    model.mockResolvedValue(response(JSON.stringify(extraction(['A', 'B'], ['C']))));
    const combined = await ask(run(extraction([])), ['A', 'B', 'C', 'D']);
    expect(model).toHaveBeenCalledTimes(1);
    expect(model.mock.calls[0][0].input).toContain('- D');
    expect(names(combined)).toEqual(['A', 'B']);
    expect(combined.dropped).toEqual(['C']);
  });

  it('drops only what the second reply says is gone, never what it is unsure of', async () => {
    const reasons = [
      'Gone: the 2027 list leaves it out.',
      'Not found: searched for it by name.',
      ' ',
      'Could not find the program in the available pages',
      'Program not found: web search failed',
      'Gone? Could not verify, the page was unavailable.',
      'Gone from the search results.',
    ];
    const missing = ['B', 'C', 'D', 'E', 'F', 'G', 'H'];
    const again = extraction(['A'], missing);
    again.excluded.forEach((entry, index) => (entry.reason = reasons[index]));
    model.mockResolvedValue(response(JSON.stringify(again)));
    const first = run(extraction(['A'], ['I']));
    expect((await ask(first, [...missing, 'I'])).dropped).toEqual(['B']);
  });

  it('keeps a retired program that came back in the first reply', async () => {
    model.mockResolvedValue(response(JSON.stringify(extraction(['A', 'B']))));
    const combined = await askAboutMissing(
      run(extraction(['A', 'Retired Camp'])),
      ['B'],
      provider,
      '2026-12-21',
      { ...options, existingPrograms: ['A', 'B', 'Retired Camp'] }
    );
    expect(names(combined)).toEqual(['A', 'Retired Camp', 'B']);
  });

  it('leaves the first reply as it is, nothing dropped, when the second call fails', async () => {
    model.mockRejectedValue(new Error('timed out'));
    const first = run(extraction(['A'], ['B']));
    expect(await ask(first, ['B'])).toBe(first);
    expect(first.dropped).toBeUndefined();
  });
});
