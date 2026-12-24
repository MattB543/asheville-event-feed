import { beforeEach, describe, expect, it, vi } from 'vitest';
import { asc, eq, sql } from 'drizzle-orm';
import { db } from '../../lib/db';
import { events } from '../../lib/db/schema';

const EMBEDDING = Array.from({ length: 1536 }, () => 0.5);
const generateTagsAndSummary = vi.fn();
const generateEmbedding = vi.fn();

vi.mock('../../lib/ai/tagAndSummarize', async (original) => ({
  ...(await original<object>()),
  generateTagsAndSummary,
}));
vi.mock('../../lib/ai/embedding', async (original) => ({
  ...(await original<object>()),
  generateEmbedding,
}));

const { main } = await import('./redo-bare-summaries');

describe('rewriting the summaries of events without a description', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log')
      .mockReset()
      .mockImplementation(() => {});
    generateTagsAndSummary.mockReset();
    generateTagsAndSummary.mockResolvedValue({
      ok: true,
      tags: ['Live Music'],
      summary: 'New.',
      onlineOnly: false,
    });
    generateEmbedding.mockReset();
    generateEmbedding.mockResolvedValue(EMBEDDING);
    await db.execute(sql`TRUNCATE events CASCADE`);
    // The same start for all, so only the id orders them; the last has a description
    const startDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await db.insert(events).values(
      [null, ' \n\u00a0', null, 'A real description.'].map((description, i) => ({
        id: `${i}0000000-0000-4000-8000-000000000000`,
        sourceId: `${i}`,
        source: 'AVL_TODAY',
        title: `Band ${i}`,
        description,
        startDate,
        url: `https://example.com/${i}`,
        aiSummary: 'Old.',
        tags: ['Dining', 'Christmas'],
      }))
    );
  });

  const rows = () => db.select().from(events).orderBy(asc(events.id));
  const summaries = async () => (await rows()).map((row) => row.aiSummary);

  it('writes only with --apply, and only events without a description', async () => {
    expect(await main([])).toBe(0);
    expect(await summaries()).toEqual(['Old.', 'Old.', 'Old.', 'Old.']);

    expect(await main(['--apply'])).toBe(0);
    expect(await summaries()).toEqual(['New.', 'New.', 'New.', 'Old.']);
    const [first] = await rows();
    expect(first.tags).toEqual(['Live Music', 'Christmas']);
    expect(first.embedding).not.toBeNull();
  });

  it('offers to score again only what it wrote, had a score and is no recurring event', async () => {
    await db.update(events).set({ score: 12 });
    await db.update(events).set({ score: null }).where(eq(events.title, 'Band 1'));
    await db.update(events).set({ recurringType: 'daily' }).where(eq(events.title, 'Band 2'));
    await main(['--apply']);
    expect(await summaries()).toEqual(['New.', 'New.', 'New.', 'Old.']);
    const printed = vi.mocked(console.log).mock.calls.flat().join('\n');
    expect(printed).toContain('rescore-events.ts 00000000 --apply');
  });

  it('continues after the last event of a batch', async () => {
    await main(['--apply', '--limit=2']);
    expect(await summaries()).toEqual(['New.', 'New.', 'Old.', 'Old.']);
    generateTagsAndSummary.mockClear();
    await main(['--apply', '--limit', '2', '--after', '10000000-0000-4000-8000-000000000000']);
    expect(await summaries()).toEqual(['New.', 'New.', 'New.', 'Old.']);
    expect(generateTagsAndSummary).toHaveBeenCalledTimes(1);
  });

  it('leaves the whole row as it was when the embedding fails, and says so', async () => {
    generateEmbedding.mockResolvedValueOnce(null);
    const before = await rows();
    expect(await main(['--apply', '--limit', '1'])).toBe(1);
    expect(await rows()).toEqual(before);
  });

  it('refuses arguments it does not know', async () => {
    await expect(main(['--aply'])).rejects.toThrow();
    await expect(main(['--after', '90000000-0000-4000-8000-000000000000'])).rejects.toThrow(
      'no event'
    );
    expect(generateTagsAndSummary).not.toHaveBeenCalled();
  });
});
