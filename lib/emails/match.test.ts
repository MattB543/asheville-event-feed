import { describe, expect, it, vi } from 'vitest';
import { computeDateFilterBounds } from '@/lib/utils/dateFilters';
import type { AlertFilters } from './filters';
import {
  eventMatcher,
  indexByTitle,
  matchesAlert,
  newEventsForAlert,
  newInTop30,
  type AlertEvent,
} from './match';
import { eventVenueKey, followFilters } from './place';

// The feed's day filter leaves out days gone by, so "today" stays before the events below
vi.setSystemTime(new Date('2027-01-05T15:00:00Z'));
const bounds = computeDateFilterBounds();
vi.useRealTimers();
const DAY = 24 * 60 * 60 * 1000;
const SIGNED_UP = new Date('2027-01-04T15:00:00Z');
const BEFORE = new Date(SIGNED_UP.getTime() - DAY);
const AFTER = new Date(SIGNED_UP.getTime() + DAY);

let ids = 0;
function event(overrides: Partial<AlertEvent> = {}): AlertEvent {
  ids += 1;
  return {
    id: `event-${ids}`,
    title: 'Quiz Night',
    organizer: 'Quiz Co',
    location: 'The Grey Eagle, 185 Clingman Ave, Asheville, NC',
    startDate: new Date('2027-01-15T00:00:00Z'), // Thursday 7 PM Eastern
    createdAt: AFTER,
    description: 'Teams of six.',
    aiSummary: null,
    source: 'AVL_TODAY',
    zip: '28801',
    price: '$10',
    imageUrl: null,
    tags: ['Trivia'],
    timeUnknown: false,
    score: 10,
    ...overrides,
  };
}

const matches = (filters: AlertFilters, overrides: Partial<AlertEvent> = {}) =>
  matchesAlert(event(overrides), filters, bounds);

describe('matchesAlert', () => {
  it('reads words, tags, days, times and price as the feed does', () => {
    expect(matches({ search: 'quiz' })).toBe(true);
    expect(matches({ search: 'banjo' })).toBe(false);
    expect(matches({ tagsInclude: ['Trivia', 'Comedy'] })).toBe(true);
    expect(matches({ tagsExclude: ['Trivia'] })).toBe(false);
    expect(matches({ days: [4] })).toBe(true);
    expect(matches({ days: [5] })).toBe(false);
    expect(matches({ times: ['evening'] })).toBe(true);
    expect(matches({ times: ['morning'] })).toBe(false);
    expect(matches({ price: 'free' })).toBe(false);
    expect(matches({ price: 'free' }, { price: 'Free' })).toBe(true);
    expect(matches({ maxPrice: 5 })).toBe(false);
    expect(matches({ dateStart: '2027-01-14', dateEnd: '2027-01-14' })).toBe(true);
    expect(matches({ dateStart: '2027-01-15' })).toBe(false);
  });

  it('knows a venue however the listing writes it', () => {
    expect(matches({ venue: 'The Grey Eagle' })).toBe(true);
    expect(matches({ venue: 'Grey Eagle Taqueria' })).toBe(true);
    expect(matches({ venue: 'The Orange Peel' })).toBe(false);
    expect(
      matches(
        { venue: 'The Grey Eagle' },
        { location: '185 Clingman Ave', organizer: 'Grey Eagle' }
      )
    ).toBe(true);
    // Merely naming it isn't being there
    expect(
      matches(
        { venue: 'The Grey Eagle' },
        { location: 'Odyssey ClayWorks, Asheville, NC', description: 'After party at Grey Eagle' }
      )
    ).toBe(false);
  });

  it('matches the organizer as a whole, not a word in it', () => {
    expect(matches({ organizer: 'quiz co' })).toBe(true);
    expect(matches({ organizer: 'Quiz' })).toBe(false);
  });

  it('holds an event with no tags yet back from an alert that leaves some out', () => {
    const filters = { search: 'quiz', tagsExclude: ['Karaoke'] };
    expect(matches(filters, { tags: [] })).toBe(false);
    expect(matches(filters, { tags: null })).toBe(false);
    expect(matches(filters)).toBe(true);
    expect(matches({ search: 'quiz' }, { tags: [] })).toBe(true);
  });

  it('never matches on a name with no letters in it', () => {
    const nameless = { organizer: '♪♪', location: '***, Asheville, NC' };
    expect(matches({ organizer: '★★★' }, nameless)).toBe(false);
    expect(matches({ venue: '★★★' }, nameless)).toBe(false);
  });

  it('leaves camps out unless the alert is for camps', () => {
    const camp = { source: 'CAMPS', tags: ['Summer Camp'] };
    expect(matches({ search: 'quiz' }, camp)).toBe(false);
    expect(matches({ tagsInclude: ['Summer Camp'] }, camp)).toBe(true);
  });
});

describe('newEventsForAlert', () => {
  const run = (
    events: AlertEvent[],
    {
      sent = [],
      listed = events,
      filters = { tagsInclude: ['Trivia'] },
    }: { sent?: string[]; listed?: AlertEvent[]; filters?: AlertFilters } = {}
  ) =>
    newEventsForAlert(
      { createdAt: SIGNED_UP },
      new Set(sent),
      eventMatcher(events, bounds)(filters),
      indexByTitle(listed)
    );

  it('sends what was listed after the alert was made, once', () => {
    const fresh = event();
    expect(run([fresh]).map((item) => item.event.id)).toEqual([fresh.id]);
    expect(run([event({ createdAt: BEFORE })])).toEqual([]);
    expect(run([fresh], { sent: [fresh.id] })).toEqual([]);
  });

  it('still finds an event whose tags came hours later', () => {
    const untagged = event({ tags: null });
    expect(run([untagged])).toEqual([]);
    expect(run([{ ...untagged, tags: ['Trivia'] }])).toHaveLength(1);
  });

  it('doesn’t call another date of a listed series new', () => {
    const listed = event({ createdAt: BEFORE });
    const nextWeek = event({ startDate: new Date(listed.startDate.getTime() + 7 * DAY) });
    expect(run([nextWeek], { listed: [listed, nextWeek] })).toEqual([]);
    // The same title somewhere else by someone else is another event
    const elsewhere = event({
      organizer: 'Pub Quiz Inc',
      location: 'Odyssey ClayWorks, Asheville, NC',
    });
    expect(run([elsewhere], { listed: [listed, elsewhere] })).toHaveLength(1);
    // Last year's festival doesn't hide this year's
    const lastYear = event({
      createdAt: BEFORE,
      startDate: new Date(listed.startDate.getTime() - 365 * DAY),
    });
    const thisYear = event();
    expect(run([thisYear], { listed: [lastYear, thisYear] })).toHaveLength(1);
  });

  it('needs more than a title and a town in common for two dates of one series', () => {
    const inTown = { location: 'Asheville, NC', organizer: 'Unknown' };
    const listed = event({ ...inTown, createdAt: BEFORE });
    for (const organizer of ['Unknown', 'N/A', null]) {
      const other = event({ ...inTown, organizer });
      expect(run([other], { listed: [listed, other] }), String(organizer)).toHaveLength(1);
    }
    // One street address is enough
    const [before, after] = [
      { location: '12 Nowhere Lane Road, Marshall, NC 28753', createdAt: BEFORE },
      { location: '12 Nowhere Lane Road, Marshall' },
    ].map((place) => event({ ...place, organizer: null }));
    expect(run([after], { listed: [before, after] })).toEqual([]);
  });

  it('doesn’t call a second source’s copy new, even of a hidden or past row', () => {
    const first = event({ createdAt: BEFORE, organizer: null });
    const copy = event({ organizer: 'Someone Else', source: 'EVENTBRITE' });
    expect(run([copy], { listed: [first, copy] })).toEqual([]);
  });

  it('shows a new series once, with its other dates', () => {
    const dates = [0, 7, 14].map((days) =>
      event({ startDate: new Date(Date.parse('2027-01-15T00:00:00Z') + days * DAY) })
    );
    const [only, ...rest] = run(dates);
    expect(rest).toEqual([]);
    expect(only.event.id).toBe(dates[0].id);
    expect(only.otherDates.map((other) => other.id)).toEqual([dates[1].id, dates[2].id]);
    // Once one of them has gone out, the rest are that series' repeat dates
    expect(run(dates, { sent: [dates[0].id] })).toEqual([]);
  });

  it('puts the best first', () => {
    const plain = event({ title: 'Small quiz', score: 5 });
    const great = event({ title: 'Giant quiz', score: 25 });
    expect(run([plain, great]).map((item) => item.event.title)).toEqual([
      'Giant quiz',
      'Small quiz',
    ]);
  });
});

describe('newInTop30', () => {
  const WEEK = 7 * DAY;
  const on = (title: string, days = 0, overrides: Partial<AlertEvent> = {}) =>
    event({ title, startDate: new Date(AFTER.getTime() + days * DAY), ...overrides });
  const fresh = (top30: AlertEvent[], sent: AlertEvent[] = []) =>
    newInTop30(top30, new Set(sent.map(({ id }) => id)), indexByTitle([...top30, ...sent])).map(
      ({ event: { title }, rank }) => `#${rank} ${title}`
    );

  it('is all of it the first time, then only what wasn’t sent, at its place in the list', () => {
    const [a, b, c] = [on('Alpha'), on('Bravo'), on('Charlie')];
    expect(fresh([a, b, c])).toEqual(['#1 Alpha', '#2 Bravo', '#3 Charlie']);
    expect(fresh([c, a, b], [a])).toEqual(['#1 Charlie', '#3 Bravo']);
    expect(fresh([b, a], [a, b, c])).toEqual([]);
  });

  it('doesn’t count another date of one they had as new, but does another place’s', () => {
    const had = on('Drag Brunch');
    const place = { organizer: 'Somebody Else', location: 'Hall 2, 2 Main St, Asheville, NC' };
    expect(fresh([on('Drag Brunch', 7)], [had])).toEqual([]);
    expect(fresh([on('Drag Brunch', 7, place)], [had])).toEqual(['#1 Drag Brunch']);
    // The yearly festival coming back
    expect(fresh([on('Drag Brunch', (52 * WEEK) / DAY)], [had])).toEqual(['#1 Drag Brunch']);
  });

  it('knows the days of one event as one, whichever of them it goes by', () => {
    // Nothing but the title and the town to tell them by
    const where = { organizer: null, location: 'Asheville, NC' };
    const [first, second] = [on('Folk Festival', 0, where), on('Folk Festival', 1, where)];
    const merged = { ...second, top30Occurrences: [first, second] };
    expect(fresh([merged], [first])).toEqual([]);
    expect(fresh([merged])).toEqual(['#1 Folk Festival']);
  });
});

describe('followFilters', () => {
  it('offers the venue, then the organizer, then the tag', () => {
    expect(followFilters(event())).toEqual({ venue: 'The Grey Eagle' });
    const unknownPlace = '12 Nowhere Lane Road, Marshall, NC';
    expect(followFilters(event({ location: unknownPlace }))).toEqual({ organizer: 'Quiz Co' });
    expect(followFilters(event({ location: unknownPlace, organizer: null }))).toEqual({
      tagsInclude: ['Trivia'],
    });
    expect(
      followFilters(event({ location: null, organizer: null, tags: ['Something odd'] }))
    ).toBeNull();
  });

  it('doesn’t take a time or a number at the end of a title for a venue', () => {
    for (const end of ['7pm', '7:30 PM', '7 pm', '11am', '2027']) {
      const title = `Quiz Night @ ${end}`;
      expect(eventVenueKey({ title, location: 'Asheville, NC' }), end).toBeNull();
      expect(eventVenueKey(event({ title })), end).toBe('grey eagle');
    }
    expect(eventVenueKey({ title: 'Quiz Night @ Club 828' })).toBe('club 828');
  });
});
