import { describe, expect, it } from 'vitest';
import { pickDiscoverEvents } from './discoverPicks';

const NOW = new Date('2026-12-21T17:00:00Z');

let nextId = 0;
const event = (title: string, startDate: string, more: Record<string, unknown> = {}) => ({
  id: `${String(++nextId).padStart(8, '0')}-0000-4000-8000-000000000000`,
  title,
  startDate,
  location: 'Eulogy, 10 Buxton Ave, Asheville, NC',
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

  it('shows a weekly event once, on its soonest date', () => {
    const later = event('Storytime', '2027-01-12T15:00:00Z', { similarity: 0.98 });
    const soonest = event('Storytime', '2026-12-29T15:00:00Z', { similarity: 0.95 });
    const picks = run([later, soonest], []);
    expect(picks).toHaveLength(1);
    expect(picks[0].id).toBe(soonest.id);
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
