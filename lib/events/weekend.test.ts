import { describe, expect, it } from 'vitest';
import { planWeekend, weekendRange, type WeekendRow } from './weekend';

let nextId = 0;
const row = (title: string, startDate: string, more: Partial<WeekendRow> = {}): WeekendRow => ({
  id: `${String(++nextId).padStart(8, '0')}-0000-4000-8000-000000000000`,
  title,
  startDate,
  timeUnknown: false,
  location: 'Eulogy, 10 Buxton Ave, Asheville, NC',
  organizer: null,
  price: null,
  imageUrl: null,
  aiSummary: null,
  score: 5,
  ...more,
});

const titles = (events: { title: string }[]) => events.map(({ title }) => title);

describe('weekendRange', () => {
  it('names the month once, or both when the weekend spans two', () => {
    expect(weekendRange('2026-12-23')).toBe('Dec 25-27');
    expect(weekendRange('2027-04-28')).toBe('Apr 30-May 2');
  });
});

describe('planWeekend', () => {
  const WEDNESDAY = new Date('2026-12-23T17:00:00Z');
  // 6 PM on Saturday, December 26
  const SATURDAY = new Date('2026-12-26T23:00:00Z');

  it('sorts events into their Eastern days and leaves out the rest of the week', () => {
    const days = planWeekend(
      [
        row('Thursday, late', '2026-12-25T04:30:00Z'),
        row('Friday, late', '2026-12-26T04:30:00Z'),
        row('Sunday', '2026-12-27T20:00:00Z'),
        row('Monday', '2026-12-28T20:00:00Z'),
      ],
      WEDNESDAY
    );
    expect(days.map(({ date, best }) => [date, titles(best)])).toEqual([
      ['2026-12-25', ['Friday, late']],
      ['2026-12-26', []],
      ['2026-12-27', ['Sunday']],
    ]);
  });

  it('leads with the six best by score and lists the others by time', () => {
    const [friday] = planWeekend(
      [
        row('Evening, unscored', '2026-12-26T00:00:00Z', { score: null }),
        row('Morning', '2026-12-25T15:00:00Z', { score: 1 }),
        ...[12, 20, 14, 13, 11, 10].map((score) =>
          row(`Score ${score}`, '2026-12-25T18:00:00Z', { score })
        ),
      ],
      WEDNESDAY
    );
    expect(titles(friday.best)).toEqual([
      'Score 20',
      'Score 14',
      'Score 13',
      'Score 12',
      'Score 11',
      'Score 10',
    ]);
    expect(titles(friday.rest)).toEqual(['Morning', 'Evening, unscored']);
  });

  it("ranks an event by its best showing's score", () => {
    const [friday] = planWeekend(
      [
        row('Rudolph', '2026-12-25T19:00:00Z', { score: null }),
        row('Rudolph', '2026-12-25T23:30:00Z', { score: 20 }),
        ...Array.from({ length: 6 }, (_, i) =>
          row(`Score ${10 + i}`, '2026-12-25T18:00:00Z', { score: 10 + i })
        ),
      ],
      WEDNESDAY
    );
    expect(titles(friday.best)[0]).toBe('Rudolph');
    expect(titles(friday.rest)).toEqual(['Score 10']);
  });

  it("shows one entry for a day's showings of one event, but not for two venues' or two days'", () => {
    const days = planWeekend(
      [
        row('Rudolph', '2026-12-26T19:00:00Z'),
        row('RUDOLPH ', '2026-12-26T23:30:00Z'),
        row('Rudolph', '2026-12-27T19:00:00Z'),
        row('Rudolph', '2026-12-26T20:00:00Z', { location: 'The Odd, 1045 Haywood Rd' }),
      ],
      WEDNESDAY
    );
    expect(days.map(({ best }) => best.map((e) => e.showings.map(({ time }) => time)))).toEqual([
      [],
      [['2:00 PM', '6:30 PM'], ['3:00 PM']],
      [['2:00 PM']],
    ]);
  });

  it('says for a group only what holds for all its showings, and shows what any of them has', () => {
    const at = ['2026-12-26T19:00:00Z', '2026-12-26T23:30:00Z'];
    const [, saturday] = planWeekend(
      [
        row('Rudolph', at[0], { price: 'Free' }),
        row('Rudolph', at[1], { price: '$20', imageUrl: 'https://example.com/a.jpg' }),
        row('Nutcracker', at[0], { price: '$20' }),
        row('Nutcracker', at[1], { price: '$20 ', aiSummary: 'A ballet.' }),
        row('Half listed', at[0], { price: '$20' }),
        row('Half listed', at[1], { price: null }),
      ],
      WEDNESDAY
    );
    const shown = saturday.best.map((e) => [e.title, e.price, e.imageUrl, e.summary]);
    expect(shown).toEqual([
      ['Rudolph', null, 'https://example.com/a.jpg', null],
      ['Nutcracker', '$20', null, 'A ballet.'],
      ['Half listed', null, null, null],
    ]);
  });

  it("doesn't take two hosts' events for showings of one when they name only the town", () => {
    const [, saturday] = planWeekend(
      ['Venue A', 'Venue B', null, null].map((organizer) =>
        row('Open Mic', '2026-12-26T23:00:00Z', { location: 'Asheville, NC', organizer })
      ),
      WEDNESDAY
    );
    expect(saturday.best).toHaveLength(4);
  });

  it('drops the days that are over, and folds away what began hours ago', () => {
    const days = planWeekend(
      [
        row('Friday', '2026-12-26T00:00:00Z'),
        row('Breakfast', '2026-12-26T14:00:00Z'),
        row('Under way', '2026-12-26T21:00:00Z'),
        row('No time given', '2026-12-26T05:00:00Z'),
        row('Tonight', '2026-12-27T01:00:00Z'),
      ],
      SATURDAY
    );
    expect(days.map(({ date }) => date)).toEqual(['2026-12-26', '2026-12-27']);
    expect(titles(days[0].best)).toEqual(['No time given', 'Under way', 'Tonight']);
    expect(days[0].best[0].showings[0].time).toBeNull();
    expect(titles(days[0].earlier)).toEqual(['Breakfast']);
  });
});
