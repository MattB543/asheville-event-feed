import { describe, expect, it } from 'vitest';
import { pickDiscoverEvents, sameEventKey } from './discoverPicks';

const NOW = new Date('2026-12-21T17:00:00Z');

let nextId = 0;
const event = (title: string, startDate: string, more: Record<string, unknown> = {}) => ({
  id: `${String(++nextId).padStart(8, '0')}-0000-4000-8000-000000000000`,
  title,
  startDate,
  source: 'AVL_TODAY',
  tags: [] as string[] | null,
  location: 'Eulogy, 10 Buxton Ave, Asheville, NC' as string | null,
  organizer: null,
  imageUrl: null as string | null,
  score: 5 as number | null,
  similarity: 0.8,
  ...more,
});

const run = (
  similar: ReturnType<typeof event>[],
  top30: ReturnType<typeof event>[],
  eventId = 'viewed'
) => pickDiscoverEvents({ eventId, similar, top30, now: NOW });

describe('sameEventKey', () => {
  const key = (location: string | null, organizer: string | null = 'City Arts') =>
    sameEventKey({ title: 'Open Mic', location, organizer });

  it('reads one event through its case, spacing and street spellings', () => {
    expect(sameEventKey({ title: ' OPEN  mic', location: 'EULOGY, 10 Buxton Avenue' })).toBe(
      sameEventKey({ title: 'Open Mic', location: 'Eulogy,  10 Buxton Ave, Asheville, NC 28801' })
    );
    expect(key('The Well, 3 South Main St. #4, Asheville')).toBe(key('The Well, 3 S Main Street'));
  });

  it('needs the same organizer when the location is only a town', () => {
    for (const town of [
      'Asheville, NC',
      'West Asheville',
      'Black Mountain, NC 28711',
      'TBA',
      null,
    ]) {
      expect(key(town, 'Venue A')).toBe(key(town, ' venue  a'));
      expect(key(town, 'Venue A')).not.toBe(key(town, 'Venue B'));
      for (const nobody of [null, '', 'Unknown', 'N/A', 'TBA'])
        expect(key(town, nobody)).toBeNull();
    }
    expect(key('Asheville, NC')).not.toBe(key('Black Mountain, NC'));
    // A venue or a street is enough, whoever is listed as the host
    expect(key('Black Mountain Brewing, Black Mountain, NC', 'Venue A')).toBe(
      key('Black Mountain Brewing, Black Mountain, NC', null)
    );
    expect(key('101 Main St, Asheville, NC', null)).not.toBeNull();
  });

  it('never matches two street addresses', () => {
    const keys = [
      key('101 Main St, Asheville, NC'),
      key('202 Patton Ave, Asheville, NC'),
      key('101 N Main St, Asheville, NC'),
      key('101 S Main St, Asheville, NC'),
      key('City Arts, 303 Main St, Asheville, NC'),
      // The venue's name starts with a number too
      key('27 Club, 180 Patton Ave, Asheville, NC'),
      key('27 Club, 1 Haywood St, Asheville, NC'),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('pickDiscoverEvents', () => {
  it('picks the closest, a higher-rated similar one, then the top event', () => {
    const picks = run(
      [
        event('Karaoke', '2026-12-24T23:00:00Z', { similarity: 0.9 }),
        event('Best Ever Karaoke', '2026-12-29T23:00:00Z', { similarity: 0.88 }),
        event('Beer Choir', '2027-01-08T23:00:00Z', { similarity: 0.82, score: 17 }),
      ],
      [event('The Avett Brothers', '2027-01-01T01:00:00Z', { score: 26 })]
    );
    expect(picks.map(({ reason, title, date }) => [reason, title, date])).toEqual([
      ['Most like this one', 'Karaoke', 'Thu, Dec 24'],
      ['Similar, but rated higher', 'Beer Choir', 'Fri, Jan 8'],
      ['#1 in the next 30 days', 'The Avett Brothers', 'Thu, Dec 31'],
    ]);
  });

  it('only calls something better when it is rated higher and soon', () => {
    const picks = run(
      [
        event('Closest', '2026-12-24T23:00:00Z', { similarity: 0.9, score: 12 }),
        event('Rated lower', '2026-12-25T23:00:00Z', { score: 9 }),
        event('Months away', '2027-03-18T23:00:00Z', { score: 20 }),
      ],
      []
    );
    expect(picks.map(({ title }) => title)).toEqual(['Closest']);
  });

  it('compares nothing with an event that has no score yet', () => {
    const picks = run(
      [
        event('Closest', '2026-12-24T23:00:00Z', { similarity: 0.9, score: null }),
        event('Scored', '2026-12-25T23:00:00Z', { score: 9 }),
      ],
      []
    );
    expect(picks.map(({ title }) => title)).toEqual(['Closest']);
  });

  it('keeps two venues with the same title apart', () => {
    const elsewhere = event('Open Mic', '2026-12-22T23:00:00Z', {
      location: 'The Odd, 1045 Haywood Rd, Asheville, NC',
      similarity: 0.6,
    });
    const match = event('Open Mic', '2027-01-12T23:00:00Z', { similarity: 0.95 });
    expect(run([elsewhere, match], [])[0].id).toBe(match.id);
  });

  it('suggests no online events or camps, and claims no place it does not know', () => {
    const picks = run(
      [
        event('Zoom Class', '2026-12-24T23:00:00Z', { location: 'Online', similarity: 0.95 }),
        event('Camp', '2026-12-24T23:00:00Z', { source: 'CAMPS', similarity: 0.94 }),
        event('Somewhere', '2026-12-24T23:00:00Z', { location: null }),
      ],
      []
    );
    expect(picks.map(({ title, venue }) => [title, venue])).toEqual([['Somewhere', '']]);
  });

  it('shows a weekly event once, on its soonest date', () => {
    const later = event('Storytime', '2027-01-12T15:00:00Z', { similarity: 0.98 });
    const soonest = event('Storytime', '2026-12-29T15:00:00Z', { similarity: 0.95 });
    const picks = run([later, soonest], []);
    expect(picks).toHaveLength(1);
    expect(picks[0].id).toBe(soonest.id);
  });

  it('keeps two events apart that have only a title in common', () => {
    const nowhere = { location: 'Asheville, NC' };
    const first = event('Live Music', '2026-12-22T23:00:00Z', { ...nowhere, similarity: 0.6 });
    const match = event('Live Music', '2026-12-29T23:00:00Z', { ...nowhere, similarity: 0.95 });
    expect(run([first, match], [])[0].id).toBe(match.id);
  });

  it('puts the next date first, and offers none of its other dates', () => {
    const next = event('Trivia Night', '2026-12-27T23:00:00Z', { score: 5 });
    const picks = pickDiscoverEvents({
      eventId: 'viewed',
      similar: [
        event('Music Trivia', '2026-12-22T23:00:00Z', { similarity: 0.99, score: 9 }),
        event('Trivia Night', '2026-12-25T23:00:00Z', { similarity: 0.98, score: 12 }),
        event('trivia night', '2027-01-05T23:00:00Z', { similarity: 0.97, score: 12 }),
      ],
      top30: [next],
      now: NOW,
      next: { ...next, startDate: new Date(next.startDate) },
    });
    expect(picks.map(({ reason, title, date }) => [reason, title, date])).toEqual([
      ['Next one', 'Trivia Night', 'Sun, Dec 27'],
      ['Similar, but rated higher', 'Music Trivia', 'Tue, Dec 22'],
    ]);
  });

  it('fills up from the Top 30, keeping its ranks and repeating nothing', () => {
    const shared = event('Lindy Focus', '2026-12-26T22:00:00Z', { score: 20 });
    const picks = run(
      [shared],
      [shared, event('Godsmack', '2026-12-30T00:00:00Z'), event('Avett', '2027-01-01T01:00:00Z')]
    );
    expect(picks.map(({ reason, title }) => `${title}: ${reason}`)).toEqual([
      'Lindy Focus: Most like this one',
      'Godsmack: #2 in the next 30 days',
      'Avett: #3 in the next 30 days',
    ]);
  });

  it("leaves out yesterday's event even when its time is unknown", () => {
    const yesterday = event('Yesterday', '2026-12-20T17:00:00Z', { timeUnknown: true });
    const today = event('Today', '2026-12-21T14:00:00Z', { timeUnknown: true });
    expect(run([], [yesterday, today]).map(({ title }) => title)).toEqual(['Today']);
  });

  it('leaves out Top 30 dates that began, and the event being viewed', () => {
    const viewed = event('Viewed', '2026-12-28T00:00:00Z');
    const started = event('This morning', '2026-12-21T14:00:00Z');
    const secondNight = event('Two nights', '2026-12-23T00:00:00Z');
    const twoNights = event('Two nights', '2026-12-21T14:00:00Z', {
      top30Occurrences: [
        { id: 'first', startDate: '2026-12-21T14:00:00Z' },
        { id: secondNight.id, startDate: secondNight.startDate },
      ],
    });
    const picks = run([], [viewed, started, twoNights], viewed.id);
    expect(picks.map(({ id, reason }) => [id, reason])).toEqual([
      [secondNight.id, '#3 in the next 30 days'],
    ]);
  });

  it('gives no picture for one that will not load here', () => {
    const [pick] = run(
      [event('MX', '2026-12-24T23:00:00Z', { imageUrl: 'https://mountainx.com/a.jpg' })],
      []
    );
    expect(pick.imageUrl).toBeNull();
  });
});
