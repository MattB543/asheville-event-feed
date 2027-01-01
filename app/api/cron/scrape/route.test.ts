import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FB_CONFIG } from '@/lib/config/env';
import { FacebookAuthError } from '@/lib/scrapers/facebook-profile';

const discover = vi.fn();
const upsert = vi.fn();
const failCronJob = vi.fn();
const completeCronJob = vi.fn();
const localSource = vi.fn();
vi.mock('@/lib/scrapers/facebook-discover', () => ({
  discoverAndFetchFacebookEvents: discover,
  discoverFacebookEventIds: vi.fn(),
}));
vi.mock('@/lib/scrapers/venueCalendars', () => ({ VENUES: [] }));
vi.mock('@/lib/scrapers/ncstage', () => ({ scrapeNCStage: localSource }));
vi.mock('@/lib/scrapers/ashevilleparksrec', () => ({
  scrapeAshevilleParksRec: () => Promise.resolve([]),
}));
vi.mock('@/lib/db', () => ({
  db: {
    select: () => ({
      from: () => Object.assign([{ count: 1 }], { where: () => Promise.resolve([]) }),
    }),
  },
}));
vi.mock('@/lib/db/upsertScrapedEvent', () => ({ upsertScrapedEvent: upsert }));
vi.mock('@/lib/cron/jobTracker', () => ({
  startCronJob: () => Promise.resolve('run'),
  completeCronJob,
  failCronJob,
}));
vi.mock('@/lib/cache/invalidation', () => ({ invalidateEventsCache: vi.fn() }));
vi.mock('@/lib/events/facebookImages', () => ({
  copyFacebookImages: () => Promise.resolve({ copied: 0 }),
}));

const { GET } = await import('./route');
const run = (query: string) =>
  GET(
    new Request('http://localhost/api/cron/scrape?' + query, {
      headers: { authorization: 'Bearer test-secret' },
    })
  );
const original = { ...FB_CONFIG };
beforeEach(() => {
  vi.clearAllMocks();
  upsert.mockResolvedValue({ inserted: true });
  localSource.mockResolvedValue([
    { source: 'NC_STAGE', title: 'Play', url: 'https://example.org/play' },
  ]);
  vi.stubEnv('CRON_SECRET', 'test-secret');
  vi.stubEnv('VERCEL', undefined);
  Object.assign(FB_CONFIG, { enabled: true, useBrowserProfile: true, cookies: {}, tokens: {} });
  for (const method of ['log', 'error', 'warn'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});
afterEach(() => {
  Object.assign(FB_CONFIG, original);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('reports login failure and saves the other nightly sources', async () => {
  discover.mockRejectedValueOnce(new FacebookAuthError('Login wall detected'));
  const response = await run('only=local');
  expect(await response.json()).toMatchObject({
    success: false,
    stats: { failures: { scrapers: 1 } },
  });
  expect(upsert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ source: 'NC_STAGE' }));
  expect(failCronJob).toHaveBeenCalledWith(
    'run',
    expect.stringContaining('facebook:login'),
    expect.objectContaining({ onlyLocal: true, inserted: 1 })
  );
  expect(failCronJob.mock.calls[0][2]).toHaveProperty(
    'scrapers',
    expect.arrayContaining([expect.objectContaining({ name: 'Facebook', ok: false, events: 0 })])
  );
  expect(completeCronJob).not.toHaveBeenCalled();
});

it('records a failed standalone retry without running other scrapers or saving events', async () => {
  discover.mockRejectedValueOnce(new FacebookAuthError('Could not extract tokens'));
  expect((await run('source=Facebook')).status).toBe(502);
  expect(localSource).not.toHaveBeenCalled();
  expect(upsert).not.toHaveBeenCalled();
  expect(failCronJob).toHaveBeenCalledWith(
    'run',
    expect.stringContaining('Could not extract tokens'),
    expect.objectContaining({ onlySource: 'Facebook', failures: { scrapers: 1, upsert: 0 } })
  );
});

it('keeps the attendance threshold on a successful standalone retry', async () => {
  const event = { title: 'A show', startTimestamp: 1900000000, url: 'https://example.org/show' };
  discover.mockResolvedValueOnce([
    { ...event, goingCount: 4 },
    { ...event, url: 'other', goingCount: 3 },
  ]);
  const response = await run('source=Facebook');
  expect(await response.json()).toMatchObject({ success: true, stats: { scraped: 1 } });
  expect(localSource).not.toHaveBeenCalled();
  expect(upsert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url: event.url }));
  expect(completeCronJob).toHaveBeenCalledOnce();
});

it('keeps disabled and hosted jobs out of the local profile', async () => {
  Object.assign(FB_CONFIG, { enabled: false });
  const response = await run('only=local');
  expect(await response.json()).toMatchObject({
    success: true,
    stats: { skippedSources: ['Facebook'] },
  });
  Object.assign(FB_CONFIG, { enabled: true });
  vi.stubEnv('VERCEL', '1');
  expect((await run('source=Facebook')).ok).toBe(false);
  expect(discover).not.toHaveBeenCalled();
});
