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
  it('keeps the venue’s own row with a copy’s price, and between copies the one with a price', () => {
    const venue = event({ id: 'venue', price: 'Unknown' });
    const listing = event({ id: 'mx', source: 'MOUNTAIN_X', price: '$15' });
    // A listed price beats a longer description
    const longer = event({
      id: 'avl',
      source: 'AVL_TODAY',
      price: 'Unknown',
      description: 'An evening of jazz, at length.',
    });
    expect(findDuplicates([listing, venue])).toMatchObject([
      { keep: { id: 'venue' }, remove: [{ id: 'mx' }], fieldUpdates: { price: '$15' } },
    ]);
    expect(findDuplicates([longer, listing])).toMatchObject([
      { keep: { id: 'mx' }, remove: [{ id: 'avl' }] },
    ]);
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
    // Two other sources may just have two addresses for one place, but a single source doesn't
    const meetup = { ...herring, source: 'MEETUP' };
    expect(findDuplicates([meetup, { ...fletcher, source: 'EVENTBRITE' }])).toHaveLength(1);
    expect(findDuplicates([meetup, { ...fletcher, source: 'MEETUP' }])).toEqual([]);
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

  it('knows The Hook by the names other sources use, and not Haunt by spoon + hook', () => {
    const gauntlet = atVenue(
      'own',
      'The Hook at HopFly',
      '101 S Lexington Ave, Asheville, NC',
      'The Comedy Gauntlet'
    );
    const copy = (organizer: string, location: string) => ({
      ...gauntlet,
      id: 'copy',
      source: 'EVENTBRITE',
      title: 'Gauntlet of Stand-Ups',
      organizer,
      location,
    });
    for (const listing of [
      copy(
        'Up The Creek Asheville',
        'The Hook at HopFly, 101 South Lexington Avenue, Asheville, NC'
      ),
      copy('The Hook', 'The Hook, Asheville, NC'),
    ]) {
      expect(findDuplicates([listing, gauntlet])).toMatchObject([
        { keep: { id: 'own' }, remove: [{ id: 'copy' }] },
      ]);
    }
    const haunt = copy('Haunt by spoon + hook', 'Haunt by spoon + hook, Asheville, NC');
    expect(findDuplicates([haunt, gauntlet])).toEqual([]);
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

  it('keeps one venue’s showings on a day apart, but not a copy with the wrong hour', () => {
    // 2026-11-05 at that hour, Eastern
    const show = (id: string, source: string, title: string, hour: number, minute = 0) =>
      event({
        id,
        source,
        title,
        organizer: source === 'EVENTBRITE' ? 'Modelface Comedy' : 'RAD Brewing Co',
        location: 'RAD Brewing Co, 13 Mystery St, Asheville, NC',
        startDate: new Date(Date.UTC(2026, 10, 5, hour + 5, minute)),
      });
    const merged = (...rows: ReturnType<typeof show>[]) => findDuplicates(rows).length > 0;

    // One word in common, besides the venue's name
    const mic = show('mic', 'MEETUP', 'Comedy Open Mic at RAD Brewing', 18, 30);
    expect(merged(mic, show('a', 'EVENTBRITE', 'RAD Brewing: Comedy Insurrection', 20))).toBe(
      false
    );
    // Labelled as one of two, by either source
    const early = show('early', 'AVL_TODAY', 'Drew Morgan Comedy Special', 18);
    const late = show('late', 'EVENTBRITE', 'Drew Morgan Comedy Special (late show)', 20, 30);
    expect(merged(early, late)).toBe(false);
    // One source lists it twice
    expect(merged(early, { ...early, id: 'b', startDate: late.startDate })).toBe(false);

    // Two sources disagreeing on the hour, one giving none (midnight), or doors against showtime
    expect(merged(early, show('c', 'EVENTBRITE', 'Drew Morgan Comedy Special', 20))).toBe(true);
    expect(merged(late, show('d', 'AVL_TODAY', 'Drew Morgan', 0))).toBe(true);
    const dateOnly = show('d', 'AVL_TODAY', 'Drew Morgan', 9);
    expect(merged(late, dateOnly)).toBe(false);
    expect(merged(late, { ...dateOnly, timeUnknown: true })).toBe(true);
    expect(merged(late, show('e', 'AVL_TODAY', 'Drew Morgan', 19, 30))).toBe(true);
  });

  it('still has a matinee and an evening show after several runs', () => {
    const show = (id: string, source: string, hour: number, price = 'Unknown') =>
      event({
        id,
        source,
        price,
        title: 'A Christmas Carol',
        startDate: new Date(Date.UTC(2026, 11, 5, hour + 5)),
      });
    let rows = [
      show('matinee', 'GREY_EAGLE', 14),
      show('evening', 'GREY_EAGLE', 19),
      show('copy', 'MOUNTAIN_X', 14, '$30'),
      { ...show('undated', 'AVL_TODAY', 9, '$30'), timeUnknown: true },
    ];
    for (let run = 0; run < 3; run++) {
      const removed = findDuplicates(rows).flatMap((group) => group.remove.map((r) => r.id));
      rows = rows.filter((r) => !removed.includes(r.id));
    }
    expect(rows.map((r) => r.id)).toEqual(['matinee', 'evening']);
  });

  it('needs more than the occasion in common to match two places', () => {
    const party = (id: string, title: string, place: string) =>
      event({ id, title, organizer: place, location: `${place}, Asheville, NC`, source: id });
    const lookout = party('a', "New Year's Eve 2027 at Lookout!", 'Lookout Brewing');
    const still = party('b', "New Year's Eve 2027 at Wildwood Still", 'Wildwood Still');
    expect(findDuplicates([lookout, still])).toEqual([]);
    // The act is the same: one source just has another name for the place
    const act = "New Year's Eve with Abbey Elmore Band";
    expect(findDuplicates([party('a', act, 'Oklawaha'), party('b', act, 'Downtown')])).toHaveLength(
      1
    );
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

  it('counts a description of only spaces and line breaks as none', () => {
    const blank = ' \n                              \n';
    const jazz = (id: string, description: string) => event({ id, description });
    expect(mergeFields(jazz('k', 'Jazz.'), [jazz('l', blank)])).toBeUndefined();
    expect(mergeFields(jazz('k', blank), [jazz('l', 'Jazz.')])).toEqual({ description: 'Jazz.' });
  });

  it('returns nothing when the winner already has everything', () => {
    expect(
      mergeFields(event({ id: 'k' }), [event({ id: 'l', description: 'Tiny' })])
    ).toBeUndefined();
  });
});
