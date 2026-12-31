import { describe, expect, it } from 'vitest';
import { expandCalendar } from './icalendar';
import {
  VENUES,
  readJsonLd,
  readSquarespace,
  readTribe,
  readWineDown,
  toScrapedEvents,
  type VenueCalendar,
} from './venueCalendars';

const now = new Date('2026-12-18T17:00:00Z'); // noon Eastern
const horizon = new Date('2027-03-18T17:00:00Z');
const venue = (key: string): VenueCalendar => VENUES.find((v) => v.key === key)!;

describe('VENUES', () => {
  it('has unique keys and names, since they identify rows and scraper results', () => {
    expect(new Set(VENUES.map((v) => v.key)).size).toBe(VENUES.length);
    expect(new Set(VENUES.map((v) => v.name)).size).toBe(VENUES.length);
  });
});

describe('readTribe', () => {
  const event = {
    id: 7,
    title: 'Live Music W/ The Hang',
    url: 'https://example.com/event/hang/',
    start_date: '2026-12-18 20:00:00',
  };
  const read = (over: object) => readTribe({ events: [{ ...event, ...over }], total_pages: 1 });

  it('reads the venue clock as Eastern', () => {
    expect(read({})[0].startDate.toISOString()).toBe('2026-12-19T01:00:00.000Z');
    expect(read({ start_date: '2027-07-01 20:00:00' })[0].startDate.toISOString()).toBe(
      '2027-07-02T00:00:00.000Z'
    );
  });

  it('treats midnight as no time given, and drops all-day entries', () => {
    expect(read({ start_date: '2026-12-26 00:00:00' })[0].timeUnknown).toBe(true);
    expect(read({ all_day: true })).toEqual([]);
  });

  it('keeps only costs that are prices', () => {
    expect(read({ cost: '$16 &#8211; $30' })[0].price).toBe('$16 - $30');
    expect(read({ cost: '&#x24;15.00' })[0].price).toBe('$15');
    expect(read({ cost: 'Free' })[0].price).toBe('Free');
    expect(read({ cost: 'See below for pricing' })[0].price).toBeUndefined();
  });
});

describe('readSquarespace', () => {
  it('resolves links, drops stray milliseconds and ignores a folder as a picture', () => {
    const [event] = readSquarespace(
      {
        upcoming: [
          {
            id: 'x1',
            title: 'Peter Falbo',
            startDate: Date.parse('2026-12-19T23:30:00Z') + 417,
            fullUrl: '/events/peter-falbo',
            assetUrl: 'https://static1.squarespace.com/static/abc/',
          },
        ],
      },
      'https://www.bluemountainpizza.com/events'
    );
    expect(event.url).toBe('https://www.bluemountainpizza.com/events/peter-falbo');
    expect(event.startDate.toISOString()).toBe('2026-12-19T23:30:00.000Z');
    expect(event.imageUrl).toBeUndefined();
  });

  it('throws when the page has no events list', () => {
    expect(() => readSquarespace({}, 'https://example.com/events')).toThrow();
  });
});

describe('readJsonLd', () => {
  const page = (data: object) =>
    `<script type="application/ld+json">${JSON.stringify(data)}</script>`;

  it('finds events inside a venue, and takes the ticket link when the event has none', () => {
    const events = readJsonLd(
      page({
        '@type': 'Place',
        event: [
          {
            '@type': 'Event',
            name: 'Dance Party',
            startDate: '2026-12-19T21:00:00-05:00',
            offers: {
              '@type': 'AggregateOffer',
              lowPrice: '0.00',
              url: 'https://tix.example/e/55',
            },
          },
        ],
      })
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ id: '55', url: 'https://tix.example/e/55', price: 'Free' });
  });

  it('throws when there are none, so the run records a failure', () => {
    expect(() => readJsonLd(page({ '@type': 'Place' }))).toThrow();
  });
});

describe('readWineDown', () => {
  const show = (name: string, when: string) =>
    `<img data-src="https://example.com/${name}.jpg"><h2><strong>${name}</strong></h2><h3><span>${when}</span></h3><p>A bio.</p>`;

  it('works out the year, the time and the picture', () => {
    const [eve, january] = readWineDown(
      show('Aoife', 'Thursday, December 24 &#8211; 4:30-6:30PM') +
        show('Marc', 'Thursday January 28 6PM'),
      now
    );
    expect(eve.startDate.toISOString()).toBe('2026-12-24T21:30:00.000Z');
    expect(january.startDate.toISOString()).toBe('2027-01-28T23:00:00.000Z');
    expect(january.imageUrl).toBe('https://example.com/Marc.jpg');
    expect(january.description).toBe('A bio.');
  });

  it('keeps a show with no time, and throws on a page with no shows', () => {
    expect(readWineDown(show('Aoife', 'Friday, January 8'), now)[0].timeUnknown).toBe(true);
    expect(() => readWineDown('<h2>Menu</h2>', now)).toThrow();
  });
});

describe('expandCalendar', () => {
  it('expands a series with its cancelled and moved dates, across the clock change', async () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:trivia@google.com',
      'SUMMARY:Trivia',
      'DTSTART;TZID=America/New_York:20270301T180000',
      'RRULE:FREQ=WEEKLY;COUNT=4',
      'EXDATE;TZID=America/New_York:20270308T180000',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:trivia@google.com',
      'RECURRENCE-ID;TZID=America/New_York:20270315T180000',
      'SUMMARY:Trivia',
      'DTSTART;TZID=America/New_York:20270316T190000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const dates = await expandCalendar(ics, now, new Date('2027-04-01T00:00:00Z'));
    expect(dates.map((d) => [d.id, d.startDate.toISOString()])).toEqual([
      ['trivia-2027-03-01', '2027-03-01T23:00:00.000Z'],
      ['trivia-2027-03-15', '2027-03-16T23:00:00.000Z'],
      ['trivia-2027-03-22', '2027-03-22T22:00:00.000Z'],
    ]);
  });
});

describe('toScrapedEvents', () => {
  const raw = (title: string, over: object = {}) => ({
    id: title,
    title,
    startDate: new Date('2026-12-20T00:00:00Z'),
    url: `https://example.com/${encodeURIComponent(title)}`,
    ...over,
  });
  const titles = (key: string, ...list: ReturnType<typeof raw>[]) =>
    toScrapedEvents(venue(key), list, now, horizon).map((e) => e.title);

  it('drops closures, food trucks, private and members’ entries, and keeps look-alikes', () => {
    expect(
      titles(
        'trailside',
        ...[
          'CLOSED: Christmas Day',
          'Food Truck: Tacos',
          'Private Event',
          'Members-Only Preview',
          'Closing Time: A Semisonic Tribute',
        ].map((t) => raw(t))
      )
    ).toEqual(['Closing Time: A Semisonic Tribute']);
  });

  it('marks a cancelled event for cleanup instead of leaving its old row live', () => {
    expect(
      titles(
        'artmuseum',
        raw('*Cancelled* Adult Studio'),
        raw('Yoga', { cancelled: true }),
        raw('No Trivia on New Years Day')
      )
    ).toEqual([
      'Cancelled: *Cancelled* Adult Studio',
      'Cancelled: Yoga',
      'Cancelled: No Trivia on New Years Day',
    ]);
    // Written once when the title already says so
    expect(titles('artmuseum', raw('Cancelled: Yoga', { cancelled: true }))).toEqual([
      'Cancelled: Yoga',
    ]);
  });

  it('stores no guessed price, so a real one can fill it', () => {
    const price = (description: string) =>
      toScrapedEvents(venue('trailside'), [raw('Bingo', { description })], now, horizon)[0].price;
    expect(price('Join us for dinner. Tickets required, get tickets on our website.')).toBe(
      'Unknown'
    );
    expect(price('$15 for 15 games! Cash prizes from $10-$100.')).toBe('Unknown');
    expect(price('9pm-2am, $5 cover')).toBe('$5');
  });

  it('keeps only matching entries of a mostly unrelated calendar', () => {
    expect(titles('jcc', raw('Mountain Music'), raw('Swim Lessons'))).toEqual(['Mountain Music']);
    expect(titles('silverspoon', raw('Winter Classic Horse Show'), raw('Line Dancing'))).toEqual([
      'Line Dancing',
    ]);
    expect(titles('copperpenny', raw('Prime Rib Night'), raw('Silas Gray'))).toEqual([
      'Silas Gray',
    ]);
  });

  it('splits one feed between a brewery’s taprooms', () => {
    const list = [
      raw('Tiki Luau', { labels: ['Hi-Wire South Slope'] }),
      raw('Vinyl Swap', { labels: ['Hi-Wire RAD Beer Garden'] }),
      raw('South Slope Benefit', { labels: ['Hi-Wire Biltmore Village'] }),
      raw('$5 Pints', { labels: ['Hi-Wire South Slope', 'Specials'] }),
    ];
    expect(titles('hiwiresouthslope', ...list)).toEqual(['Tiki Luau']);
    expect(titles('hiwirerad', ...list)).toEqual(['Vinyl Swap']);
  });

  it('names the venue when the title says nothing without it', () => {
    expect(titles('perisocial', raw('New Year&#8217;s Eve'))).toEqual([
      "New Year's Eve at Peri Social House",
    ]);
    expect(titles('beatchurch', raw('DJ Mikaya'))).toEqual(['Beat Church: DJ Mikaya']);
  });

  it('drops past and far-off entries, but keeps today’s with no time', () => {
    // With no time, the readers put a show at 7 PM Eastern
    const yesterday = { startDate: new Date('2026-12-18T00:00:00Z'), timeUnknown: true };
    const today = { startDate: new Date('2026-12-18T05:00:00Z') };
    expect(
      titles(
        'dugout',
        raw('Last night', yesterday),
        raw('Over', today),
        raw('Tonight', { ...today, timeUnknown: true }),
        raw('Next summer', { startDate: new Date('2027-07-01T00:00:00Z') })
      )
    ).toEqual(['Tonight']);
  });

  it('gives events without a page of their own a distinct link to the calendar page', () => {
    const events = toScrapedEvents(
      venue('trailside'),
      [
        raw('Chess', { id: 'a', url: undefined }),
        raw('Paint', { id: 'b', url: 'message:%3Cx%3E' }),
      ],
      now,
      horizon
    );
    expect(events.map((e) => e.url)).toEqual([
      'https://trailsidebrews.com/weekly-specials--events#a',
      'https://trailsidebrews.com/weekly-specials--events#b',
    ]);
    expect(events[0].location).toBe('Trailside Brewing Co, 873 Lenox Park Dr, Hendersonville, NC');
  });
});
