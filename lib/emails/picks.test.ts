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

  it('runs from the start of Friday to the end of Sunday', () => {
    const { start, end } = issueWindow(ISSUE);
    expect(start.toISOString()).toBe('2027-01-08T05:00:00.000Z');
    expect(end.toISOString()).toBe('2027-01-11T04:59:59.000Z');
  });
});

describe('canStandBehind', () => {
  it('wants a time and a place, but not a description', () => {
    expect(canStandBehind(event('Good'))).toBe(true);
    expect(canStandBehind(event('Bare', { description: null }))).toBe(true);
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
  const FRI = new Date('2027-01-09T00:00:00Z');
  const SAT = new Date('2027-01-10T00:00:00Z');
  const SUN = new Date('2027-01-11T00:00:00Z');

  it('takes the two best of each list for each day, and goes down one when an event is in already', () => {
    const day = (name: string, startDate: Date) => {
      const [a, b, c, d, e, f, g] = [...'abcdefg'].map((letter) =>
        event(`${name} ${letter}`, { startDate })
      );
      // a, b from overall; c, d from weird, past a; e, f from social, past b and c
      return { overall: [a, b, g], weird: [a, c, d, g], social: [b, c, e, f, g] };
    };
    const days = [day('Sun', SUN), day('Fri', FRI), day('Sat', SAT)];
    const picks = pickThursday(
      {
        overall: days.flatMap(({ overall }) => overall),
        weird: days.flatMap(({ weird }) => weird),
        social: days.flatMap(({ social }) => social),
        goodAlone: new Set(),
      },
      ISSUE,
      NONE
    );
    expect(picks.map(({ event: { title }, list }) => `${title} ${list}`)).toEqual(
      ['Fri', 'Sat', 'Sun'].flatMap((name) => [
        `${name} a overall`,
        `${name} b overall`,
        `${name} c weird`,
        `${name} d weird`,
        `${name} e social`,
        `${name} f social`,
      ])
    );
  });

  it('shows the best of a list first, whichever starts first', () => {
    const best = event('Best', { startDate: new Date('2027-01-09T02:00:00Z') });
    const next = event('Next');
    const weird = event('Weird', { startDate: new Date('2027-01-08T18:00:00Z') });
    expect(titles(rankings([best, next], { weird: [weird] }))).toEqual(['Best', 'Next', 'Weird']);
  });

  it('has a run of several days only once, on its first', () => {
    const run = [FRI, SAT, SUN].map((startDate) => event('A play', { startDate }));
    const others = ['One', 'Two'].map((title) => event(title, { startDate: SAT }));
    const picks = pickThursday(rankings([...run, ...others]), ISSUE, NONE);
    expect(picks.map((pick) => pick.event.title)).toEqual(['A play', 'One', 'Two']);
    expect(picks[0].event.startDate).toEqual(FRI);
  });

  it('skips the wrong days, dropped picks and recent titles; the next one takes the place', () => {
    const events = Array.from({ length: 5 }, (_, i) => event(`Event ${'abcde'[i]}`));
    const early = event('Too early', { startDate: new Date('2027-01-08T00:00:00Z') });
    const monday = event('Too late', { startDate: new Date('2027-01-12T00:00:00Z') });
    const list = [early, monday, ...events];
    const picked = titles(rankings(list, { social: list }), {
      ids: new Set([events[0].id]),
      titles: new Set(['event b']),
    });
    expect(picked).toEqual(['Event c', 'Event d', 'Event e']);
  });

  it('sticks to an issue’s own picks once it has started going out', () => {
    const events = ['a', 'b', 'c', 'd'].map((name) => event(`Event ${name}`));
    const chosen = new Set(events.slice(1).map(({ id }) => id));
    const picked = pickThursday(rankings([event('Newer'), ...events]), ISSUE, NONE, chosen);
    expect(picked.map((pick) => pick.event.title)).toEqual(['Event b', 'Event c', 'Event d']);
  });

  it('keeps an issue’s picks under the same lists on its second run', () => {
    const [a, b, c, d, e, f, g] = [...'abcdefg'].map((name) => event(`Event ${name}`));
    const lists = { weird: [a, c, d, e], social: [g, b, e, f] };
    const first = pickThursday(rankings([a, b, c], lists), ISSUE, NONE);
    const chosen = new Set(first.map((pick) => pick.event.id));
    expect(first).toHaveLength(6);
    expect(pickThursday(rankings([a, b, c], lists), ISSUE, NONE, chosen)).toEqual(first);
  });

  it('is nothing at all with fewer than three', () => {
    const [one, two, three] = ['One', 'Two', 'Three'].map((title) => event(title));
    expect(titles(rankings([one, two], { weird: [one, two] }))).toEqual([]);
    expect(titles(rankings([one, two], { weird: [one, two, three] }))).toHaveLength(3);
  });

  it('says free only when the listing does, and good alone only for the best of that list', () => {
    const free = event('Free thing', { price: 'Free' });
    const unknown = event('Unknown price', { price: 'Unknown' });
    const donation = event('Donation', { price: 'Free - $20 donation' });
    const picks = pickThursday(
      rankings([free, unknown], { social: [donation], goodAlone: new Set([donation.id]) }),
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
