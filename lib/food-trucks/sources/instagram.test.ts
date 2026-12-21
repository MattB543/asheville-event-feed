import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchPosts,
  INSTAGRAM_SOURCES,
  postsWithStops,
  readPosts,
  stopsFromReply,
  toPost,
  type Post,
} from './instagram';

const range = { today: '2026-12-21', until: '2027-02-19', signal: new AbortController().signal };
const truck = { name: 'Beefie Boys', isVenue: false };
const venue = { name: 'Turgua Brewing', isVenue: true };

const post = (caption: string, over: Partial<Post> = {}): Post => ({
  caption,
  date: '2026-12-20',
  time: '09:00',
  url: 'https://www.instagram.com/p/abc/',
  pictures: [],
  ...over,
});
type Stop = Parameters<typeof stopsFromReply>[3][number];
const stop = (over: Partial<Stop> = {}): Stop => ({
  post: 1,
  date: '2026-12-22',
  weekday: null,
  truck: null,
  place: null,
  address: null,
  start: '16:00',
  end: '20:00',
  ...over,
});
const none = new Set<number>();

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('postsWithStops', () => {
  const picked = (posts: Post[], account = truck) =>
    postsWithStops(posts, account, range.today).map(({ caption }) => caption);

  it('takes recent posts that name a day, and schedules for longer', () => {
    expect(picked([post('Come see us tonight!'), post('New merch')])).toEqual([
      'Come see us tonight!',
    ]);
    expect(picked([post('Tuesday at Turgua', { date: '2026-12-01' })])).toEqual([]);
    expect(picked([post('December schedule', { date: '2026-12-01' })])).toHaveLength(1);
    expect(picked([post('November schedule', { date: '2026-11-01' })])).toEqual([]);
  });

  it("takes a venue's posts only when they mention trucks or a schedule", () => {
    expect(picked([post('Trivia tonight'), post('Monday 🚚 Delish')], venue)).toEqual([
      'Monday 🚚 Delish',
    ]);
  });
});

describe('stopsFromReply', () => {
  it('names the place as the directory does, account names included', () => {
    const posts = [post('Tomorrow: turguabrewing 4-8. Wed: Burning Blush Brewery')];
    const stops = [
      stop({ place: 'turguabrewing' }),
      stop({ date: '2026-12-23', weekday: 'Wed', place: 'Burning Blush Brewery' }),
    ];
    expect(stopsFromReply(truck, posts, none, stops, range)).toMatchObject([
      { truckName: 'Beefie Boys', placeName: 'Turgua Brewing', start: '16:00', url: posts[0].url },
      { placeName: 'Burning Blush Brewery' },
    ]);
  });

  it("names a venue's trucks, by their account too", () => {
    const posts = [post('Tuesday: MADRONA. Wednesday: el_bodegon_street_food Food Truck')];
    const stops = [
      stop({ weekday: 'Tuesday', truck: 'MADRONA' }),
      stop({ date: '2026-12-23', truck: 'el_bodegon_street_food' }),
    ];
    const [first, second] = stopsFromReply(venue, posts, none, stops, range);
    expect(first.truckName).toMatch(/madrona/i);
    expect(first.placeName).toBeUndefined();
    expect(second.truckName).toMatch(/bodeg/i);
  });

  it('drops what the post does not bear out', () => {
    const posts = [post('Tuesday at Turgua, then somewhere_new_2026, then a private event')];
    const drops = [
      stop({ place: 'Highland Brewing' }),
      stop({ place: 'Turgua', weekday: 'Friday' }),
      stop({ place: 'Turgua', date: '2026-12-19' }),
      stop({ place: 'Turgua', post: 2 }),
      stop({ place: 'somewhere_new_2026' }),
      stop({ place: 'a private event' }),
      stop({ place: null }),
    ];
    expect(stopsFromReply(truck, posts, none, drops, range)).toEqual([]);
  });

  it('holds "tomorrow" to the day after the post', () => {
    const posts = [
      post('We’re off today. At theradbrewco tomorrow from 1-8', { date: '2026-12-20' }),
    ];
    const read = (date: string) =>
      stopsFromReply(truck, posts, none, [stop({ place: 'theradbrewco', date })], range);
    expect(read('2026-12-21')).toMatchObject([{ placeName: 'RAD Brewing' }]);
    expect(read('2026-12-22')).toEqual([]);
  });

  it('takes a name that is only in the picture, when the picture was read', () => {
    const posts = [post('December schedule!')];
    const stops = [stop({ place: 'New Belgium' })];
    expect(stopsFromReply(truck, posts, none, stops, range)).toEqual([]);
    expect(stopsFromReply(truck, posts, new Set([1]), stops, range)).toHaveLength(1);
    const booked = [stop({ place: 'Private Event' })];
    expect(stopsFromReply(truck, posts, new Set([1]), booked, range)).toEqual([]);
  });
});

describe('readPosts', () => {
  it('asks nothing when no post could hold a stop', async () => {
    const ask = vi.fn();
    expect(await readPosts(truck, [post('Thank you all!')], range, { ask })).toEqual([]);
    expect(ask).not.toHaveBeenCalled();
  });

  it("loads a schedule's pictures, and no others", async () => {
    const load = vi.fn().mockResolvedValue('jpeg');
    const ask = vi.fn().mockResolvedValue([stop({ place: 'New Belgium', post: 2 })]);
    const posts = [
      post('See you tonight', { pictures: ['burger.jpg'] }),
      post('December schedule', { pictures: ['month.jpg'] }),
    ];
    const stops = await readPosts(truck, posts, range, { ask, load });
    expect(load.mock.calls).toEqual([['month.jpg', range.signal]]);
    expect(stops).toMatchObject([{ placeName: 'New Belgium', date: '2026-12-22' }]);
  });
});

describe('toPost', () => {
  it('dates a post in Eastern time and leaves videos out of the pictures', () => {
    const media = {
      timestamp: '2026-12-21T02:30:00+0000',
      permalink: 'https://www.instagram.com/p/abc/',
      media_type: 'CAROUSEL_ALBUM' as const,
      children: {
        data: [
          { media_type: 'IMAGE', media_url: 'one.jpg' },
          { media_type: 'VIDEO', media_url: 'clip.mp4' },
        ],
      },
    };
    expect(toPost(media)).toEqual({
      caption: '',
      date: '2026-12-20',
      time: '21:30',
      url: media.permalink,
      pictures: ['one.jpg'],
    });
  });
});

// Last: the pause it starts outlives the test
it('stops asking once Meta says the hour is used up', async () => {
  vi.stubEnv('INSTAGRAM_ACCESS_TOKEN', 'token');
  vi.stubEnv('INSTAGRAM_USER_ID', '1');
  const refused = { error: { code: 4, message: '(#4) Application request limit reached' } };
  const fetch = vi.fn().mockResolvedValue({ status: 403, json: () => Promise.resolve(refused) });
  vi.stubGlobal('fetch', fetch);
  await expect(fetchPosts('one', range.signal)).rejects.toThrow('limit reached');
  await expect(fetchPosts('two', range.signal)).rejects.toThrow('not asked');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('reads venues and the trucks that move around', () => {
  const keys = INSTAGRAM_SOURCES.map(({ key }) => key);
  expect(keys).toContain('instagram:turgua');
  expect(keys).toContain('instagram:north-meats-south');
  expect(keys).not.toContain('instagram:munchys');
});
