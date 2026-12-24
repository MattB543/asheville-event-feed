import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { campProviders, camps } from '@/lib/db/schema';
import type { CampCard, Provider } from './contract';
import type { SavedExtraction } from './extract';
import { importCamps } from './importCamps';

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

describe('a camp missing from new extractions', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await db.execute(sql`TRUNCATE camp_providers CASCADE`);
    await round(1, ['Hiking Camp', 'Kayak Camp']);
  });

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
