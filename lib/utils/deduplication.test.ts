import { describe, expect, it } from 'vitest';
import { findDuplicates, mergeFields, type EventForDedup } from './deduplication';

const event = (over: Partial<EventForDedup>): EventForDedup => ({
  id: 'a',
  title: 'Jazz Night with the Blue Ridge Trio',
  organizer: 'Grey Eagle',
  location: '185 Clingman Ave, Asheville, NC',
  startDate: new Date('2026-11-07T00:00:00Z'),
  price: '$15',
  description: 'An evening of jazz.',
  createdAt: new Date('2026-11-01T00:00:00Z'),
  source: 'GREY_EAGLE',
  ...over,
});

describe('findDuplicates', () => {
  it('pairs the same show from two sources and keeps the one with a price', () => {
    // A listed price beats a longer description
    const venue = event({
      id: 'venue',
      price: 'Unknown',
      description: 'An evening of jazz, at length.',
    });
    const listing = event({ id: 'mx', source: 'MOUNTAIN_X', price: '$15' });
    const [group] = findDuplicates([venue, listing]);
    expect(group.keep.id).toBe('mx');
    expect(group.remove.map((e) => e.id)).toEqual(['venue']);
  });

  it('leaves different shows at the same time apart', () => {
    const jazz = event({ id: 'jazz' });
    const comedy = event({
      id: 'comedy',
      title: 'Stand-up Comedy Open Mic',
      organizer: 'Eulogy',
      location: 'Eulogy, Asheville, NC',
    });
    expect(findDuplicates([jazz, comedy])).toEqual([]);
  });

  it('never merges summer camp listings', () => {
    const camp = (id: string) => event({ id, title: 'Summer Camp Week', source: 'CAMPS' });
    expect(findDuplicates([camp('one'), camp('two')])).toEqual([]);
  });

  it('keeps one organizer’s same-named events at different places apart', () => {
    const workday = (id: string, title: string, location: string, source = 'BOUNTIFUL_CITIES') =>
      event({ id, title, location, source, organizer: 'Bountiful Cities', price: 'Free' });
    const herring = workday('herring', 'Herring Garden Workdays', '32 Harnett St, Asheville, NC');
    const fletcher = workday(
      'fletcher',
      'Hall Fletcher Garden Workdays',
      'Hall Fletcher Elementary School, 60 Ridgelawn Rd, Asheville, NC'
    );
    expect(findDuplicates([herring, fletcher])).toEqual([]);
    // The same pair from a source without the guard does merge
    expect(
      findDuplicates([
        { ...herring, source: 'MEETUP' },
        { ...fletcher, source: 'MEETUP' },
      ])
    ).toHaveLength(1);
  });

  const atVenue = (id: string, organizer: string, street: string, title: string) =>
    event({
      id,
      title,
      organizer,
      location: `${organizer}, ${street}`,
      source: 'VENUE_CALENDAR',
      price: 'Unknown',
    });

  it('keeps two venues’ New Year’s Eve parties apart, and one venue’s different events', () => {
    const revival = atVenue(
      'a',
      'Revival',
      '66 Asheland Ave, Asheville, NC',
      "New Year's Eve Party"
    );
    const capella = atVenue(
      'b',
      'Capella on 9',
      '10 Broadway St, Asheville, NC',
      "New Year's Eve Party"
    );
    const jazz = atVenue('c', 'Revival', '66 Asheland Ave, Asheville, NC', 'Revival Jazz Brunch');
    const soul = atVenue('d', 'Revival', '66 Asheland Ave, Asheville, NC', 'Revival Soul Night');
    expect(findDuplicates([revival, capella])).toEqual([]);
    expect(findDuplicates([jazz, soul])).toEqual([]);
    // Nor with another source's party on a different street, whatever the street is called
    const hiwire = atVenue('f', 'Hi-Wire', '2A Huntsman Pl, Asheville, NC', 'Quiz Extravaganza');
    const pub = { ...hiwire, id: 'g', source: 'FACEBOOK', organizer: 'Westville Pub' };
    expect(findDuplicates([hiwire, { ...pub, location: '147 1st Ave E, Asheville, NC' }])).toEqual(
      []
    );
    const inn = {
      ...capella,
      id: 'e',
      source: 'FACEBOOK',
      location: '290 Macon Ave, Asheville, NC',
    };
    expect(findDuplicates([revival, inn])).toEqual([]);
  });

  it('keeps an early and a late set, and the museum apart from Pack Square Park', () => {
    const early = atVenue('a', 'Revival', '66 Asheland Ave, Asheville, NC', 'Angela Autumn');
    const late = { ...early, id: 'b', startDate: new Date(early.startDate.getTime() + 9000000) };
    expect(findDuplicates([early, late])).toEqual([]);

    const museum = atVenue(
      'c',
      'Asheville Art Museum',
      'Asheville Art Museum, 2 S Pack Square, Asheville, NC',
      'The Art of Wellbeing'
    );
    const park = {
      ...museum,
      id: 'd',
      source: 'FACEBOOK',
      organizer: 'Art in the Park',
      location: 'Pack Square Park, Asheville, NC',
      title: 'Asheville Art in the Park',
      startDate: new Date(museum.startDate.getTime() + 7200000),
    };
    expect(findDuplicates([museum, park])).toEqual([]);

    const talk = {
      ...museum,
      id: 'e',
      source: 'AVL_TODAY',
      title: 'Art Break | Kimberly English',
      startDate: new Date(museum.startDate.getTime() + 14400000),
    };
    expect(findDuplicates([museum, talk])).toEqual([]);
  });

  it('needs more than one shared word when the times are over an hour apart', () => {
    const workshop = atVenue(
      'a',
      'RAD Brewing Co',
      '13 Mystery St, Asheville, NC',
      'Comedy Workshop'
    );
    const copy = (title: string, hours: number) => ({
      ...workshop,
      id: 'b',
      source: 'EVENTBRITE',
      organizer: 'Modelface Comedy',
      title,
      startDate: new Date(workshop.startDate.getTime() + hours * 3600000),
    });
    expect(findDuplicates([workshop, copy('Big Dog Comedy', 2)])).toEqual([]);
    expect(findDuplicates([workshop, copy('Big Dog Comedy', 0)])).toHaveLength(1);
    expect(findDuplicates([workshop, copy('Free Comedy Workshop', 2)])).toHaveLength(1);

    // The venue's own name doesn't count
    const mic = { ...workshop, title: 'Open Mic at RAD Brewing Co' };
    expect(findDuplicates([mic, copy('Jazz at RAD Brewing Co', 0)])).toEqual([]);

    // Whatever the order, a copy of the workshop doesn't take the show with it
    const copied = { ...copy('Comedy Workshop', 0), id: 'c' };
    const show = copy('Big Dog Comedy', 2);
    for (const rows of [
      [copied, show, workshop],
      [workshop, show, copied],
    ]) {
      expect(findDuplicates(rows).flatMap((group) => group.remove.map((r) => r.id))).toEqual(['c']);
    }
  });

  it('keeps the venue’s own listing over a copy of it, filling its gaps', () => {
    const own = atVenue(
      'own',
      'Little Jumbo',
      '241 Broadway St, Asheville, NC',
      'Tim Fischer Quartet'
    );
    const copy = event({
      id: 'copy',
      title: 'Tim Fischer Quartet',
      organizer: 'Little Jumbo Bar',
      location: 'Little Jumbo Bar, 241 Broadway St., Asheville',
      source: 'AVL_TODAY',
      startDate: new Date('2026-11-06T05:00:00Z'), // midnight that day, for "no time given"
      price: 'Free',
    });
    const [group] = findDuplicates([copy, own]);
    expect(group.keep.id).toBe('own');
    expect(group.fieldUpdates?.price).toBe('Free');
  });
});

describe('mergeFields', () => {
  it('takes the longest description and fills gaps, never overwriting the winner', () => {
    const keep = event({ id: 'k', price: 'Unknown', imageUrl: null, description: 'Short.' });
    const loser = event({
      id: 'l',
      price: '$20',
      imageUrl: 'https://example.com/poster.jpg',
      description: 'A much longer description of the same jazz show.',
      location: 'Somewhere else',
    });
    expect(mergeFields(keep, [loser])).toEqual({
      description: 'A much longer description of the same jazz show.',
      price: '$20',
      imageUrl: 'https://example.com/poster.jpg',
    });
  });

  it('returns nothing when the winner already has everything', () => {
    expect(
      mergeFields(event({ id: 'k' }), [event({ id: 'l', description: 'Tiny' })])
    ).toBeUndefined();
  });
});
