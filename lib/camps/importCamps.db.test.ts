import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { campProviders, camps, campSites } from '@/lib/db/schema';
import { cardHash, keptCampSlug } from '@/lib/db/queries/camps';
import { confirmCampRevision, setOverride } from '@/lib/db/queries/campsAdmin';
import duplicatePairs from '@/data/camps/duplicates.json';
import type { CampCard, Provider } from './contract';
import type { SavedExtraction } from './extract';
import { importCamps } from './importCamps';
import { checkProviders, dueProviders } from './refresh';
import { createResponse } from './responses';
import type * as FetchPageText from './fetchPageText';

vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }));
vi.mock('./responses', () => ({ createResponse: vi.fn() }));
const getPage = vi.hoisted(() =>
  vi.fn((url: string) => Promise.resolve({ finalUrl: url, text: 'Welcome', links: [] }))
);
vi.mock('./fetchPageText', async (importOriginal) => ({
  ...(await importOriginal<typeof FetchPageText>()),
  createPageTextFetcher: () => ({
    get: getPage,
    close: () => Promise.resolve(),
  }),
}));

const provider: Provider = {
  key: 'soar',
  name: 'SOAR',
  urls: ['https://soar.example/camps'],
  area: 'Balsam',
  discovered_by: ['test'],
  status: 'ok',
};
const card = (name: string): CampCard =>
  ({
    name,
    type: 'day',
    categories: ['outdoors'] as unknown as CampCard['categories'],
    description: 'Hiking.',
    camp_page_url: null,
    registration_url: null,
    ages: null,
    grades: null,
    season: { year: 2027, start: null, end: null, status: 'not_posted', text: null },
    hours: null,
    extended_care: null,
    sites: [],
    sessions: [],
    prices: [],
    registration: [],
    last_year_registration_opened: null,
    availability: null,
    confidence: 'high',
    review_notes: null,
    sources: [],
  }) as unknown as CampCard;

/**
 * Imports one extraction made on `day` of January 2027. `dropped` null: the model wasn't asked
 * about the missing camps.
 */
async function round(
  day: number,
  cards: string[],
  dropped: string[] | null = [],
  response: unknown = {},
  secondLook = false
) {
  const saved = {
    provider,
    extractedAt: new Date(Date.UTC(2027, 0, day)).toISOString(),
    fingerprint: 'test',
    sourceHash: null,
    sourceLines: [],
    response,
    bundle: null,
    extraction: {
      provider_name: 'SOAR',
      website_url: null,
      notes: null,
      // Excluded without being confirmed isn't enough
      excluded: [{ name: 'Kayak Camp', reason: 'Not on the page' }],
      cards: cards.map(card),
    },
    ...(dropped && { dropped }),
    secondLook,
  } as SavedExtraction;
  return importCamps({
    source: 'test',
    providers: [provider],
    extractions: [saved],
    geocodeCache: {},
    apply: true,
  });
}

/** The live camps (in the provider's newest extraction), and which of them are marked missed. */
async function live() {
  const [{ extractedAt }] = await db.select().from(campProviders);
  const rows = (await db.select().from(camps)).filter(
    (row) => row.lastExtractedAt?.getTime() === extractedAt?.getTime()
  );
  return {
    names: rows.map((row) => row.name).sort(),
    missed: rows
      .filter((row) => row.missedAt)
      .map((row) => row.name)
      .sort(),
  };
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await db.execute(sql`TRUNCATE camp_providers CASCADE`);
  await round(1, ['Hiking Camp', 'Kayak Camp']);
});

describe('admin edits to imported camps', () => {
  it('merges concurrent fixes and resets the filter columns when fixes are cleared', async () => {
    const [original] = await db.select().from(camps).where(eq(camps.name, 'Hiking Camp'));
    const { id } = original;
    const name = 'Mountain Hiking';
    const ages = { min: 4.5, max: 8 };
    const sites = [{ name: 'Trailhead', town: 'Balsam', state: 'NC', address: null }];
    await Promise.all([
      setOverride(id, { key: 'name', value: name }),
      setOverride(id, { key: 'ages', value: ages }),
      setOverride(id, { key: 'sites', value: sites }),
    ]);
    const read = async () => (await db.select().from(camps).where(eq(camps.id, id)))[0];
    expect(await read()).toMatchObject({
      name,
      ageMin: 4,
      ageMax: 8,
      override: { name, ages, sites },
    });
    expect(await db.select().from(campSites)).toMatchObject(sites);
    expect(await confirmCampRevision(id, cardHash(original.card))).toBe('changed');
    await setOverride(id, null);
    expect(await read()).toMatchObject({
      name: 'Hiking Camp',
      ageMin: null,
      ageMax: null,
      override: null,
    });
  });

  it('only redirects a duplicate to a listed camp', async () => {
    const { drop, keep } = duplicatePairs.duplicates[0];
    const [dropped] = await db
      .update(camps)
      .set({ campKey: drop })
      .where(eq(camps.name, 'Hiking Camp'))
      .returning();
    const [kept] = await db
      .update(camps)
      .set({ campKey: keep })
      .where(eq(camps.name, 'Kayak Camp'))
      .returning();
    expect(await keptCampSlug(dropped.slug)).toBe(kept.slug);
    await db.update(camps).set({ hidden: true }).where(eq(camps.id, kept.id));
    expect(await keptCampSlug(dropped.slug)).toBeNull();
  });
});

describe('a camp missing from new extractions', () => {
  it('checks corrected seeds even when the database still has the old URL', async () => {
    const key = 'jan-s-art-academy';
    const [old] = await db.select().from(campProviders);
    await db.insert(campProviders).values({ ...old, key, urls: ['https://example.org/old'] });
    const { due } = await dueProviders([key]);
    expect(due[0].row.urls).toEqual(['https://www.jansartacademy.com/summer-camps-2027.html']);
  });

  it.each([true, false])(
    'uses one crawl and preserves manual edits through import (confirmed gone: %s)',
    async (gone) => {
      await round(8, ['Hiking Camp']);
      const [hiking] = await db.select().from(camps).where(eq(camps.name, 'Hiking Camp'));
      await setOverride(hiking.id, { key: 'description', value: 'Edited by hand' });
      const [row] = await db.select().from(campProviders);
      const model = vi.mocked(createResponse).mockReset();
      getPage.mockClear();
      const usage = { inputTokens: 10, cachedInputTokens: 5, outputTokens: 2, reasoningTokens: 0 };
      model.mockImplementationOnce((request) => {
        request.onUsage?.({ model: 'test', usage, searches: 1, fetches: 0 });
        return Promise.resolve({
          model: 'test',
          status: 'completed',
          ms: 1,
          usage,
          searches: [],
          citations: [],
          text: JSON.stringify({
            provider_name: provider.name,
            website_url: null,
            notes: null,
            cards: [],
            excluded: [
              {
                name: 'Kayak Camp',
                reason: gone ? 'Gone: provider discontinued the program' : 'Not found: uncertain',
              },
            ],
          }),
        });
      });
      const { outcomes, extractions } = await checkProviders(
        [{ row, hot: false, openingNear: false }],
        { apply: true, browser: false, endBy: Date.now() + 1_800_000 }
      );
      expect(outcomes).toMatchObject([
        { outcome: 're-extracted', ai: [{ scope: 'missing', usage }] },
      ]);
      expect(outcomes[0].unexplained).toEqual(gone ? undefined : ['Kayak Camp']);
      expect(getPage.mock.calls.filter(([url]) => url === provider.urls[0])).toHaveLength(1);
      expect(model).toHaveBeenCalledTimes(1);
      expect(model.mock.calls[0][0].lookupLimit).toBe(2);
      expect(model.mock.calls[0][0].input).toMatch(/ASKED AGAIN[^]*- Kayak Camp/);
      expect(extractions[0]).toMatchObject({
        secondLook: true,
        fingerprint: 'test',
        dropped: gone ? ['Kayak Camp'] : [],
        sourceLines: row.sourceLines,
        extraction: { cards: [card('Hiking Camp')] },
      });
      const saved = { ...extractions[0], extractedAt: '2027-01-15T00:00:00.000Z' };
      await importCamps({
        source: 'test',
        providers: [provider],
        extractions: [saved],
        geocodeCache: {},
        apply: true,
      });
      expect(await live()).toEqual(
        gone
          ? { names: ['Hiking Camp'], missed: [] }
          : { names: ['Hiking Camp', 'Kayak Camp'], missed: ['Kayak Camp'] }
      );
      const [after] = await db.select().from(camps).where(eq(camps.id, hiking.id));
      expect(after.override).toEqual({ description: 'Edited by hand' });
      const [updated] = await db.select().from(campProviders);
      const next = await checkProviders([{ row: updated, hot: false, openingNear: false }], {
        apply: false,
        browser: false,
        endBy: Date.now() + 1_800_000,
      });
      expect(next.outcomes[0].outcome).toBe('unchanged');
    }
  );

  it('stays, however often, while no extraction confirms it', async () => {
    for (const day of [8, 15, 22]) {
      const { camps: counts } = await round(day, ['Hiking Camp']);
      expect(counts).toMatchObject({ kept: 1, retired: 0 });
      expect(await live()).toEqual({
        names: ['Hiking Camp', 'Kayak Camp'],
        missed: ['Kayak Camp'],
      });
      // Still the first miss: the refresh gives it one second look, not one at every check
      const rows = await db.select().from(camps);
      const kayak = rows.find((row) => row.name === 'Kayak Camp');
      expect(kayak?.missedAt).toEqual(new Date(Date.UTC(2027, 0, 8)));
    }
    await round(29, ['Hiking Camp', 'Kayak Camp']);
    expect((await live()).missed).toEqual([]);
  });

  it('is retired by the second miss when it is confirmed', async () => {
    await round(8, ['Hiking Camp'], ['Kayak Camp']);
    expect((await live()).names).toEqual(['Hiking Camp', 'Kayak Camp']);
    const { camps: counts } = await round(15, ['Hiking Camp'], ['Kayak Camp']);
    expect(counts).toMatchObject({ kept: 0, retired: 1 });
    expect((await live()).names).toEqual(['Hiking Camp']);
  });

  it('counts the same extraction imported twice as one miss', async () => {
    await round(8, ['Hiking Camp'], ['Kayak Camp']);
    const { camps: counts } = await round(8, ['Hiking Camp'], ['Kayak Camp']);
    expect(counts).toMatchObject({ kept: 0, retired: 0 });
    expect((await live()).names).toEqual(['Hiking Camp', 'Kayak Camp']);
  });

  it('stays, with no more paid second looks, when the model could not be asked', async () => {
    await round(8, ['Hiking Camp'], null);
    await round(15, ['Hiking Camp'], null);
    const kayak = (await db.select().from(camps)).find((row) => row.name === 'Kayak Camp');
    expect(kayak?.missedAt).toEqual(new Date(Date.UTC(2027, 0, 8)));
    expect((await live()).names).toEqual(['Hiking Camp', 'Kayak Camp']);
  });

  it('earns no second look when a second look is what missed it', async () => {
    const wantsLook = async () => {
      const [{ extractedAt }] = await db.select().from(campProviders);
      const rows = await db.select().from(camps);
      return rows.some((row) => row.missedAt?.getTime() === extractedAt?.getTime());
    };
    await round(8, ['Hiking Camp']);
    expect(await wantsLook()).toBe(true);
    // The two camps left out in turn
    await round(9, ['Kayak Camp'], [], {}, true);
    expect((await live()).missed).toEqual(['Hiking Camp']);
    expect(await wantsLook()).toBe(false);
  });

  it('needs no confirmation when it is hidden', async () => {
    await db.update(camps).set({ hidden: true }).where(eq(camps.name, 'Kayak Camp'));
    await round(8, ['Hiking Camp']);
    await round(15, ['Hiking Camp']);
    expect((await live()).names).toEqual(['Hiking Camp']);
  });

  it("needs no confirmation from the WebTrac catalog, which isn't read by a model", async () => {
    await round(8, ['Hiking Camp'], [], null);
    await round(15, ['Hiking Camp'], [], null);
    expect((await live()).names).toEqual(['Hiking Camp']);
  });
});
