import { afterEach, expect, it, vi } from 'vitest';
import { scrapeLiveMusicAvl } from './livemusicavl';

const page = (totalPages: number) =>
  Response.json({
    events: [
      {
        id: 1,
        title: 'Bluegrass Jam',
        description: '',
        url: 'https://livemusicasheville.com/event/bluegrass-jam/',
        utc_start_date: '2027-01-08 00:00:00',
        cost: '',
        image: false,
        venue: { venue: 'Jack Of The Wood', city: 'Asheville', state: 'NC' },
        organizer: [],
      },
    ],
    next_rest_url: totalPages > 1 ? 'https://livemusicasheville.com/next' : undefined,
    total: totalPages,
    total_pages: totalPages,
  });
const browserCheck = () => new Response('<title>Checking your browser</title>', { status: 403 });

afterEach(() => vi.unstubAllGlobals());

it('fails, rather than returning no events, when the site refuses the first page', async () => {
  const fetchMock = vi.fn().mockResolvedValue(browserCheck());
  vi.stubGlobal('fetch', fetchMock);
  await expect(scrapeLiveMusicAvl()).rejects.toThrow('HTTP 403');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('keeps the pages already read when a later one is refused', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValueOnce(page(2)).mockResolvedValueOnce(browserCheck())
  );
  expect((await scrapeLiveMusicAvl()).map((e) => e.title)).toEqual(['Bluegrass Jam']);
});

it('returns the events of a normal run', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(page(1)));
  expect(await scrapeLiveMusicAvl()).toHaveLength(1);
});
