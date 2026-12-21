import { describe, expect, it } from 'vitest';
import {
  nearestYear,
  readArryvedList,
  readArryvedPage,
  readBuilder,
  readDevilsFoot,
  readElfsight,
  readJsonLdPage,
  readLocalist,
  readSouthernAppalachian,
  readSpotHopper,
  readTickera,
  readTuneHatch,
  readTurnTable,
  readWix,
  readWorthamList,
  readWorthamPage,
  worthamPerformances,
  type RawEvent,
} from './venueFormats';

const now = new Date('2026-12-20T17:00:00Z');
const horizon = new Date('2027-03-20T17:00:00Z');

/** "Title @ 2026-12-26T23:00" */
const brief = (events: RawEvent[]) =>
  events.map((event) => `${event.title} @ ${event.startDate.toISOString().slice(0, 16)}`);

describe('nearestYear', () => {
  it('puts January in the next year and last week in this one', () => {
    expect(nearestYear(1, 5, now)).toBe(2027);
    expect(nearestYear(12, 14, now)).toBe(2026);
  });
});

describe('readSpotHopper', () => {
  const card = (id: string, series: string, extra = '', time = '06:00 PM - 09:00 PM') => `
    <div class="event-calendar-card">
      <div class="event-image-holder"><img src="//static.spotapps.co/${series}"/></div>
      <h2>Show ${series}</h2><p class="event-day">Saturday January 2nd</p>
      <div class="event-info-text"><div data-event-id="${id}" data-origin-event-id="${series}" ${extra}></div><p>Hi</p></div>
      <p class="event-time">${time}</p>
    </div>`;

  it('takes a card’s own date when there is no grid, and drops stock posts and all-day entries', () => {
    const events = readSpotHopper(
      card('1', '1', 'data-is-recurring="false"') +
        card('2', '2', 'data-spot-promotion-id="9"') +
        card('3', '3', '', 'All day'),
      now
    );
    expect(brief(events)).toEqual(['Show 1 @ 2027-01-02T23:00']);
    expect(events[0]).toMatchObject({
      // Not dated, so that moving it doesn't leave a second row
      id: '1',
      imageUrl: 'https://static.spotapps.co/1',
    });
  });

  it('takes every date from the grid, identified by the series', () => {
    const cell = (day: string, id: string) =>
      `<div class="day-card" data-date="${day}"><a class="calendar-day-event" data-event-id="${id}"><span class="ev-time">6:30 PM</span></a></div>`;
    const events = readSpotHopper(
      card('10', '1') + card('11', '1') + cell('2026-12-22', '10') + cell('2026-12-29', '11'),
      now
    );
    expect(events.map((event) => event.id)).toEqual(['1-2026-12-22', '1-2026-12-29']);
  });

  it('tells an empty calendar from a changed page', () => {
    expect(readSpotHopper('<div class="empty-content-message">No events</div>', now)).toEqual([]);
    expect(() => readSpotHopper('<p>New site</p>', now)).toThrow('No calendar');
    expect(() => readSpotHopper(card('1', '1', '', ''), now)).toThrow('without times');
  });
});

describe('readWix', () => {
  const page = (data: unknown) =>
    `<script type="application/json" id="wix-warmup-data">${JSON.stringify(data)}</script>`;

  it('finds the widget’s list, marks cancelled events and skips ones with no date yet', () => {
    const event = (id: string, extra: object, config: object) => ({
      id,
      title: id,
      slug: `${id}-slug`,
      ...extra,
      scheduling: { config: { startDate: '2027-01-01T17:00:00.000Z', ...config } },
    });
    const events = readWix(
      page({
        a: { events: ['unrelated'] },
        b: {
          deep: {
            events: [
              event('on', {}, {}),
              event('off', { status: 3 }, {}),
              event('tbd', {}, { scheduleTbd: true }),
            ],
            hasMore: false,
          },
        },
      }),
      'https://x.test/event/'
    );
    expect(events.map((e) => [e.id, e.cancelled, e.url])).toEqual([
      ['on', false, 'https://x.test/event/on-slug'],
      ['off', true, 'https://x.test/event/off-slug'],
    ]);
  });

  it('throws without the widget', () => {
    expect(() => readWix(page({}))).toThrow('No Wix events list');
  });
});

describe('Arryved', () => {
  const page = (label: string) =>
    readArryvedPage(`<span class="ui-label" title="${label}"></span>`, now);

  it('reads the date label, with or without a year or a time', () => {
    expect(page('January 1, 2027 6:00 pm - 8:00 pm')).toMatchObject({
      startDate: new Date('2027-01-01T23:00:00Z'),
      timeUnknown: false,
    });
    expect(page('December 23 6:00 pm - 8:00 pm')?.startDate).toEqual(
      new Date('2026-12-23T23:00:00Z')
    );
    expect(page('December 21')?.timeUnknown).toBe(true);
  });

  it('skips a month’s poster', () => {
    expect(page('December 1 - December 31')).toBeUndefined();
    expect(() => page('01/05/2027 6:00 pm')).toThrow('Unreadable date');
  });

  it('lists the event pages, and accepts an empty list only when the page says so', () => {
    const box =
      '<a class="excerpt-box post-42 x" href="https://x.test/event/a/"><p class="excerpt-box-title">Trivia</p></a>';
    expect(readArryvedList(box)).toMatchObject([
      { id: '42', title: 'Trivia', url: 'https://x.test/event/a/' },
    ]);
    expect(readArryvedList('<body>Nothing coming up right now</body>')).toEqual([]);
    expect(() => readArryvedList('<body>New site</body>')).toThrow('No events list');
  });
});

describe('readLocalist', () => {
  const event = (title: string, extra: object = {}) => ({
    event: {
      id: 1,
      title,
      status: 'live',
      localist_url: `https://x.test/event/${title}`,
      event_instances: [
        { event_instance: { id: 7, start: '2027-01-07T19:30:00-05:00', all_day: false } },
      ],
      ...extra,
    },
  });

  it('drops games and events for students only, and gives a location only with a street', () => {
    const events = readLocalist({
      events: [
        event('dance', {
          location_name: 'Bryson Gym, 102 Upper College Rd, Swannanoa, NC 28778, USA',
        }),
        event('talk', { location_name: 'Room 204', status: 'canceled' }),
        event('game', { filters: { event_types: [{ name: 'Athletic' }] } }),
        event('advising', { filters: { event_audiences: [{ name: 'Students' }] } }),
      ],
    });
    expect(events.map((e) => [e.title, e.location, e.cancelled])).toEqual([
      ['dance', 'Bryson Gym, 102 Upper College Rd, Swannanoa', false],
      ['talk', undefined, true],
    ]);
  });
});

describe('readElfsight', () => {
  const read = (event: object) =>
    readElfsight(
      JSON.stringify({
        data: {
          widgets: {
            w: {
              data: {
                settings: {
                  events: [
                    {
                      id: 'e',
                      name: 'Trivia',
                      start: { date: '2027-01-05', time: '19:00' },
                      repeatPeriod: 'noRepeat',
                      location: ['l'],
                      eventType: ['t'],
                      ...event,
                    },
                  ],
                  locations: [{ id: 'l', name: 'South Slope', address: '' }],
                  eventTypes: [{ id: 't', name: 'Specials' }],
                },
              },
            },
          },
        },
      }),
      new Date('2027-02-03T17:00:00Z')
    );

  it('expands weekly and monthly repeats, up to their end', () => {
    const custom = {
      repeatPeriod: 'custom',
      repeatFrequency: 'weekly',
      repeatInterval: 1,
      repeatWeeklyOnDays: ['tu', 'th'],
    };
    expect(read(custom)).toHaveLength(9);
    const ends = { repeatEnds: 'onDate', repeatEndsDate: { date: '2027-01-12' } };
    expect(read({ ...custom, ...ends })).toHaveLength(3);
    // A leftover end on a ready-made repeat
    ends.repeatEndsDate.date = '2024-01-31';
    expect(read({ repeatPeriod: 'weeklyOn', ...ends })).toHaveLength(5);
    expect(brief(read({ repeatPeriod: 'nthDayInMonth' }))).toEqual([
      'Trivia @ 2027-01-06T00:00',
      'Trivia @ 2027-02-03T00:00',
    ]);
  });

  it('labels events with their place and type, and drops all-day and hidden ones', () => {
    expect(read({})[0].labels).toEqual(['South Slope', 'Specials']);
    expect(read({ start: { date: '2027-01-05' } })).toEqual([]);
    expect(read({ visible: false })).toEqual([]);
  });
});

describe('readBuilder', () => {
  it('expands a weekly event from today at its own clock time, across the clock change', () => {
    const data = {
      title: 'Trivia',
      fromDate: Date.parse('2026-06-03T23:00:00Z'), // 7 PM in summer
      toDate: Date.parse('2027-03-18T03:00:00Z'),
      recurring: true,
      recurringDay: { wednesday: true, friday: false },
      url: '/event/trivia',
    };
    const events = readBuilder(
      {
        results: [
          { id: 'a', published: 'published', data },
          { id: 'b', published: 'draft', data },
        ],
      },
      'https://x.test',
      now,
      horizon
    );
    expect(events).toHaveLength(13);
    expect(brief(events)[0]).toBe('Trivia @ 2026-12-24T00:00');
    // March 17, back on daylight time
    expect(brief(events).at(-1)).toBe('Trivia @ 2027-03-17T23:00');
    expect(events[0].url).toBe('https://x.test/event/trivia#2026-12-23');
  });
});

describe('readJsonLdPage', () => {
  it('keeps a Humanitix series’ dates apart, with its cheapest price', () => {
    const html = `<script type="application/ld+json">${JSON.stringify(
      ['2027-01-14', '2027-01-21'].map((day) => ({
        '@type': 'Event',
        name: 'Social',
        startDate: `${day}T17:30:00-0500`,
        offers: [{ price: 10 }, { price: 0 }],
      }))
    )}</script>`;
    const events = readJsonLdPage(html, 'https://events.humanitix.com/social', true);
    expect(events.map((e) => e.url)).toEqual([
      'https://events.humanitix.com/social#2027-01-14',
      'https://events.humanitix.com/social#2027-01-21',
    ]);
    expect(events[0]).toMatchObject({
      price: 'Free',
      startDate: new Date('2027-01-14T22:30:00Z'),
    });
  });
});

describe('readDevilsFoot', () => {
  it('reads its cards, without the all-day ones', () => {
    const card = (title: string, allDay: boolean) =>
      `<article data-event data-title="${title}" data-start="1799276400" data-all-day="${allDay}" data-url="/pages/event/${title}"></article>`;
    const html = `<div data-cards>${card('jazz', false)}${card('closed', true)}</div>`;
    expect(readDevilsFoot(html, 'https://x.test/pages/events')).toMatchObject([
      { id: 'jazz', url: 'https://x.test/pages/event/jazz' },
    ]);
    expect(() => readDevilsFoot('<p>New site</p>', 'https://x.test')).toThrow('No calendar');
  });
});

describe('readSouthernAppalachian', () => {
  const read = (title: string) =>
    brief(
      readSouthernAppalachian(
        `<div id="tec-events-loop"><div class="tec-event" id="post-5">
          <h2 class="entry-title"><a href="https://x.test/event/a">${title}</a></h2>
          <span class="tec-event-meta-value">January 2, 2027</span></div></div>`
      ).events
    );

  it('takes the start time out of the title', () => {
    expect(read('The Band (7-9pm)')).toEqual(['The Band @ 2027-01-03T00:00']);
    expect(read('Yoga (11-12:30pm)')).toEqual(['Yoga @ 2027-01-02T16:00']);
    expect(read('Jam (12-3pm)')).toEqual(['Jam @ 2027-01-02T17:00']);
  });

  it('skips entries without one: hours, closures, food trucks', () => {
    expect(read('Open for the holiday')).toEqual([]);
  });
});

describe('Wortham', () => {
  it('reads every way it writes a run of performances', () => {
    expect(worthamPerformances('Thu\u2013Sat, Jan 21\u201323 \u2022 7 pm', 2027)).toEqual([
      '2027-01-21T19:00',
      '2027-01-22T19:00',
      '2027-01-23T19:00',
    ]);
    // Only the weekdays it names
    expect(worthamPerformances('Fri & Sat, Feb 5\u201320 2027 \u2022 7:30 pm', 2026)).toEqual([
      '2027-02-05T19:30',
      '2027-02-06T19:30',
      '2027-02-12T19:30',
      '2027-02-13T19:30',
      '2027-02-19T19:30',
      '2027-02-20T19:30',
    ]);
    expect(
      worthamPerformances('Sat & Sun, Jan 16 & 17, 2027 \u2022 1 pm & 5 pm', 2026)
    ).toHaveLength(4);
    expect(worthamPerformances('Jan 21\u201323, 2027', 2027)).toEqual([]);
  });

  it('reads a show’s page into one event per performance', () => {
    const { shows } = readWorthamList(`<div class="event-teaser">
      <h3><a href="https://x.test/events/hymn/">Hymn</a></h3>January 21, 2027 - January 23, 2027</div>`);
    expect(shows).toMatchObject([{ firstDay: '2027-01-21', lastDay: '2027-01-23' }]);
    const events = readWorthamPage(
      `<h1 class="event-title">Hymn</h1><div><h4>A subtitle</h4><h4>Jan 21, 2027<br>Thu, Jan 21 \u2022 7 pm<br>Sat, Jan 23 \u2022 3 pm</h4>
       <p></p><p>Cabaret.</p><p>Puppets.</p></div>`,
      shows[0]
    );
    expect(brief(events)).toEqual(['Hymn @ 2027-01-22T00:00', 'Hymn @ 2027-01-23T20:00']);
    expect(events[0]).toMatchObject({
      url: 'https://x.test/events/hymn/#2027-01-21T19:00',
      description: 'Cabaret. Puppets.',
    });
    const run = { ...shows[0], firstDay: '2026-12-31', lastDay: '2027-01-01' };
    const page =
      '<h1 class="event-title">Hymn</h1><h4>Thu, Dec 31 \u2022 7 pm<br>Fri, Jan 1 \u2022 7 pm</h4>';
    expect(brief(readWorthamPage(page, run))).toEqual([
      'Hymn @ 2027-01-01T00:00',
      'Hymn @ 2027-01-02T00:00',
    ]);
    expect(() => readWorthamPage('<h1 class="event-title">Hymn</h1>', run)).toThrow();
  });
});

describe('readTuneHatch', () => {
  it('leaves out private and deleted shows', () => {
    const show = (id: string, extra = {}) => ({
      id,
      slug: id,
      name: id,
      startsAt: '2027-01-02T01:00:00Z',
      ...extra,
    });
    const events = readTuneHatch({
      data: [show('a'), show('b', { private: true }), show('c', { deletedAt: '2026-12-01' })],
    });
    expect(events.map((e) => e.url)).toEqual(['https://tunehatch.com/shows/a']);
  });
});

describe('readTurnTable', () => {
  it('makes one event of a night’s sets, at the clock time buyers see', () => {
    const set = (datetime: string) => ({
      datetime,
      show_id: 9,
      show: { name: 'Quartet', price_per_person: ['15.00', '15.00'], description: 'Jazz.' },
    });
    const events = readTurnTable(
      { results: [set('2027-01-03T02:30:00Z'), set('2027-01-03T01:00:00Z')] },
      'https://x.test',
      'US/Central'
    );
    // 7 PM Central on its account is the 7 PM show here
    expect(brief(events)).toEqual(['Quartet @ 2027-01-03T00:00']);
    expect(events[0]).toMatchObject({
      url: 'https://x.test/shows/9/2027-01-02',
      description: 'Sets at 7:00 PM and 8:30 PM. Jazz.',
      price: '$15',
    });
  });
});

describe('readTickera', () => {
  it('drops the date from a title and takes a price only when the excerpt is one', () => {
    const block = (title: string, excerpt: string) => `<div class="tc-single-event">
      <h5><a href="https://x.test/product/a/">${title}</a></h5>
      <div class="tc-event-date">January 13, 2027 7:00 pm</div>
      <div class="tc-event-excerpt">${excerpt}</div></div>`;
    const events = readTickera(
      block('Open Mic 1/13', 'FREE') + block('Local Live w/ Jay | 12.21', 'Donate What You Can.')
    );
    expect(events.map((e) => [e.title, e.price])).toEqual([
      ['Open Mic', 'Free'],
      ['Local Live w/ Jay', undefined],
    ]);
    expect(events[0].startDate).toEqual(new Date('2027-01-14T00:00:00Z'));
  });
});
