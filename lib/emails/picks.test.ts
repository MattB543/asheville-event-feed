import { describe, expect, it } from 'vitest';
import type { DbEvent } from '@/lib/db/queries/events';
import { canStandBehind, issueWindow, nextIssueDate, pickThursday, type Rankings } from './picks';

const ISSUE = '2027-01-07'; // A Thursday
const NONE = { ids: new Set<string>(), titles: new Set<string>() };

let ids = 0;
function event(title: string, overrides: Partial<DbEvent> = {}): DbEvent {
  ids += 1;
  return {
    id: `pick-${ids}`,
    title,
    description:
      'A real description from the listing, long enough to say what happens there and who it is for.',
    startDate: new Date('2027-01-09T00:00:00Z'), // Friday 7 PM Eastern
    location: `${title} Hall ${ids}, Asheville, NC`,
    organizer: null,
    price: '$20',
    source: 'AVL_TODAY',
    timeUnknown: false,
    tags: [],
    ...overrides,
  } as DbEvent;
}

const rankings = (overall: DbEvent[], rest: Partial<Rankings> = {}): Rankings => ({
  overall,
  social: [],
  weird: [],
  goodAlone: new Set(),
  ...rest,
});
const titles = (from: Rankings, skip = NONE) =>
  pickThursday(from, ISSUE, skip).map((pick) => pick.event.title);

describe('issue dates', () => {
  it('is today until today’s has gone out', () => {
    expect(nextIssueDate(new Date('2027-01-07T11:00:00Z'))).toBe('2027-01-07');
    expect(nextIssueDate(new Date('2027-01-07T11:30:00Z'))).toBe('2027-01-14');
    // Thursday evening in Asheville, already Friday in UTC
    expect(nextIssueDate(new Date('2027-01-08T01:00:00Z'))).toBe('2027-01-14');
    expect(nextIssueDate(new Date('2027-01-08T15:00:00Z'))).toBe('2027-01-14');
    expect(nextIssueDate(new Date('2027-01-06T15:00:00Z'))).toBe('2027-01-07');
  });

  it('runs from Thursday evening to the end of Sunday', () => {
    const { start, end } = issueWindow(ISSUE);
    expect(start.toISOString()).toBe('2027-01-07T22:00:00.000Z');
    expect(end.toISOString()).toBe('2027-01-11T04:59:59.000Z');
  });
});

describe('canStandBehind', () => {
  it('wants a real description, a time and a place', () => {
    expect(canStandBehind(event('Good'))).toBe(true);
    // An AI summary isn't the listing's own words
    expect(canStandBehind(event('Thin', { description: 'Fun.', aiSummary: 'x'.repeat(200) }))).toBe(
      false
    );
    expect(canStandBehind(event('No time', { timeUnknown: true }))).toBe(false);
    expect(canStandBehind(event('Midnight', { startDate: new Date('2027-01-09T05:00:00Z') }))).toBe(
      false
    );
    for (const location of [
      null,
      'Asheville, NC',
      'West Asheville',
      'Downtown, Asheville',
      'TBA',
    ]) {
      expect(canStandBehind(event('Nowhere', { location })), String(location)).toBe(false);
    }
    expect(canStandBehind(event('Address', { location: '12 Main St, Asheville, NC' }))).toBe(true);
  });

  it('leaves out anything that looks called off', () => {
    expect(canStandBehind(event('CANCELED: Big Show'))).toBe(false);
    expect(canStandBehind(event('Big Show (Sold Out)'))).toBe(false);
    expect(
      canStandBehind(
        event('Big Show', {
          description:
            'This event has been postponed to the spring. Tickets already bought stay good for the new date.',
        })
      )
    ).toBe(false);
    for (const said of ['description', 'aiSummary']) {
      const calledOff = `CANCELLED due to the weather. ${'We hope to see you next year. '.repeat(4)}`;
      expect(canStandBehind(event('Big Show', { [said]: calledOff })), said).toBe(false);
    }
    // A refund policy isn't a cancellation
    expect(
      canStandBehind(
        event('Big Show', {
          description:
            'Two bands and a late set, with a bar and food from six. If you need to cancel, tickets are refunded up to a day before, and a cancelled show is refunded in full.',
        })
      )
    ).toBe(true);
  });
});

describe('pickThursday', () => {
  it('picks a mix rather than five concerts', () => {
    const music = Array.from({ length: 6 }, (_, i) => event(`Band ${i}`, { tags: ['Live Music'] }));
    const others = ['Comedy', 'Crafts', 'Trivia'].map((tag) =>
      event(`${tag} night`, { tags: [tag] })
    );
    const picked = titles(rankings([...music, ...others]));
    expect(picked).toHaveLength(5);
    expect(picked.filter((title) => title.startsWith('Band'))).toHaveLength(2);
  });

  it('takes turns between the lists, one event per venue, in date order', () => {
    const [a, b, c] = [event('Overall 1'), event('Overall 2'), event('Overall 3')];
    const social = event('Social', { startDate: new Date('2027-01-07T23:00:00Z') });
    const sameVenue = event('Weird', { location: a.location });
    const weird = event('Weirder', { startDate: new Date('2027-01-10T20:00:00Z') });
    const picked = titles(rankings([a, b, c], { social: [social], weird: [sameVenue, weird] }));
    expect(picked).toEqual(['Social', 'Overall 1', 'Overall 2', 'Overall 3', 'Weirder']);
  });

  it('skips the wrong days, dropped picks and recent titles; the next one takes the place', () => {
    const events = Array.from({ length: 7 }, (_, i) => event(`Event ${'abcdefg'[i]}`));
    const early = event('Too early', { startDate: new Date('2027-01-07T20:00:00Z') });
    const monday = event('Too late', { startDate: new Date('2027-01-12T00:00:00Z') });
    const picked = titles(rankings([early, monday, ...events]), {
      ids: new Set([events[0].id]),
      titles: new Set(['event b']),
    });
    expect(picked).toEqual(['Event c', 'Event d', 'Event e', 'Event f', 'Event g']);
  });

  it('sticks to an issue’s own picks once it has started going out', () => {
    const events = ['a', 'b', 'c', 'd'].map((name) => event(`Event ${name}`));
    const chosen = new Set(events.slice(1).map(({ id }) => id));
    const picked = pickThursday(rankings([event('Newer'), ...events]), ISSUE, NONE, chosen);
    expect(picked.map((pick) => pick.event.title)).toEqual(['Event b', 'Event c', 'Event d']);
  });

  it('is nothing at all with fewer than three', () => {
    expect(titles(rankings([event('One'), event('Two')]))).toEqual([]);
    expect(titles(rankings([event('One'), event('Two'), event('Three')]))).toHaveLength(3);
  });

  it('says free only when the listing does, and good alone only for the best of that list', () => {
    const free = event('Free thing', { price: 'Free' });
    const unknown = event('Unknown price', { price: 'Unknown' });
    const donation = event('Donation', { price: 'Free - $20 donation' });
    const picks = pickThursday(
      rankings([free, unknown, donation], { goodAlone: new Set([donation.id]) }),
      ISSUE,
      NONE
    );
    expect(Object.fromEntries(picks.map((pick) => [pick.event.title, pick.free]))).toEqual({
      'Free thing': true,
      'Unknown price': false,
      Donation: false,
    });
    expect(picks.filter((pick) => pick.goodAlone).map((pick) => pick.event.title)).toEqual([
      'Donation',
    ]);
  });
});
