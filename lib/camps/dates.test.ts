import { describe, expect, it } from 'vitest';
import { calendarFile, dateEvent, googleDateUrl } from '@/app/api/camps/ics';
import listed from '@/data/camps/dates.json';
import providerList from '@/data/camps/providers.json';
import type { CampCard } from './contract';
import { calendarText, campDates, withListedTimes, type ListedDate } from './dates';
import { registrationLine, validDate, validTime } from './display';

type Camp = Parameters<typeof campDates>[0][number];
type Milestone = Camp['card']['registration'][number];

const milestone = (date: string, extra: Partial<Milestone> = {}): Milestone => ({
  audience: 'public',
  kind: 'opens',
  date,
  time: null,
  precision: 'date',
  certainty: 'announced',
  year: 2027,
  confidence: 'high',
  text: '',
  ...extra,
});

const camp = (
  slug: string,
  providerKey: string,
  registration: Milestone[],
  lastYear: string | null = null,
  availability: 'available' | 'waitlist' | null = null
): Camp => ({
  slug,
  providerKey,
  providerName: `Provider ${providerKey}`,
  providerUrl: 'https://example.org',
  confirmed: false,
  checkedAt: '2026-12-20T05:00:00.000Z',
  card: {
    name: slug,
    type: 'day',
    camp_page_url: null,
    registration,
    last_year_registration_opened: lastYear ? { date: lastYear, time: '10:00' } : null,
    availability: availability && { status: availability, scope: null, text: '' },
    season: { year: 2027, status: 'posted', start: null, end: null, text: null },
    sessions: [],
  } as unknown as Camp['card'],
});

const row = (id: string, extra: Partial<ListedDate> = {}): ListedDate => ({
  id,
  name: id,
  provider: id,
  camp: null,
  type: 'day',
  kind: 'opens',
  date: '2027-02-01',
  what: 'Registration opens',
  note: null,
  url: 'https://example.org',
  read: '2026-12-23',
  ...extra,
});

const at = (time: string) => new Date(time);
const DEC = at('2026-12-23T12:00:00-05:00');
const ids = (rows: { id: string }[]) => rows.map(({ id }) => id);

describe('campDates', () => {
  it('moves an opening to "Already open" at its own time, Eastern', () => {
    const rows = [row('a', { time: '09:00' })];
    expect(ids(campDates([], at('2027-02-01T08:59:00-05:00'), rows).ahead)).toEqual(['a']);
    const after = campDates([], at('2027-02-01T09:00:00-05:00'), rows);
    expect(after.ahead).toEqual([]);
    expect(after.open[0].what).toBe('Registration opened Feb 1');
  });

  it('keeps a deadline through its whole day', () => {
    const rows = [row('a', { kind: 'deadline', what: 'Deadline' })];
    expect(campDates([], at('2027-02-01T23:00:00-05:00'), rows).ahead).toHaveLength(1);
    const after = campDates([], at('2027-02-02T00:01:00-05:00'), rows);
    expect([after.ahead, after.open]).toEqual([[], []]);
  });

  it('says what is known once a guessed date passes, until the refresh finds one', () => {
    const rows = [row('y', { camp: 'y-camp', unsure: true, later: 'Handbook says January 1.' })];
    const now = at('2027-02-03T12:00:00-05:00');
    expect(campDates([camp('y-camp', 'y', [])], now, rows).waiting).toMatchObject([
      { id: 'y', text: 'Handbook says January 1.' },
    ]);
    const found = campDates([camp('y-camp', 'y', [milestone('2027-02-20')])], now, rows);
    expect(found.waiting).toEqual([]);
    expect(found.ahead.map(({ date }) => date)).toEqual(['2027-02-20']);
  });

  it('shows the real date when a camp confirms the very day that was guessed', () => {
    const rows = [row('y', { camp: 'y-camp', unsure: true, date: '2027-01-01', later: 'Guess.' })];
    const real = milestone('2027-01-01', { time: '08:00', precision: 'datetime' });
    const { ahead, calendar } = campDates([camp('y-camp', 'y', [real])], DEC, rows);
    expect(ahead).toMatchObject([{ time: '08:00', what: 'Registration opens', listed: false }]);
    expect(calendar).toHaveLength(1);
  });

  it('keeps the guess and the note when the directory has only an unsure date', () => {
    const rows = [row('y', { camp: 'y-camp', unsure: true, date: '2027-01-01', later: 'Guess.' })];
    const camps = [camp('y-camp', 'y', [milestone('2027-02-20', { confidence: 'low' })])];
    expect(ids(campDates(camps, DEC, rows).ahead)).toEqual(['y']);
    expect(campDates(camps, at('2027-01-05T12:00:00-05:00'), rows).waiting).toHaveLength(1);
  });

  it('replaces a bare month with the day the directory finds', () => {
    const rows = [row('m', { camp: 'm-camp', month: true, date: '2027-03-31' })];
    const { ahead } = campDates([camp('m-camp', 'm', [milestone('2027-03-10')])], DEC, rows);
    expect(ahead.map(({ date }) => date)).toEqual(['2027-03-10']);
  });

  it('moves a directory opening to "Already open", until the camp says it has closed', () => {
    const dates = [milestone('2027-02-01'), milestone('2027-04-30', { kind: 'closes' })];
    const camps = [camp('p-camp', 'p', dates)];
    expect(campDates(camps, at('2027-02-02T12:00:00-05:00'), []).open).toHaveLength(1);
    expect(campDates(camps, at('2027-05-02T12:00:00-04:00'), []).open).toEqual([]);
  });

  it('never calls an opening for some families "Already open"', () => {
    const rows = [row('e', { kind: 'early' })];
    const after = campDates([], at('2027-02-02T12:00:00-05:00'), rows);
    expect([after.ahead, after.open]).toEqual([[], []]);
  });

  it('shows the latest opening of a camp that opens in parts', () => {
    const rows = [
      row('weeks', { provider: 'museum', name: 'Museum', kind: 'open', date: null }),
      row('days', {
        provider: 'museum',
        name: 'Museum',
        what: 'Registration opens for single days',
      }),
    ];
    const { open } = campDates([], at('2027-02-02T12:00:00-05:00'), rows);
    expect(open.map(({ what }) => what)).toEqual(['Registration opened Feb 1 for single days']);
  });

  it('keeps identically named camps at different providers separate', () => {
    const rows = ['one', 'two'].map((id) => row(id, { name: 'Museum', kind: 'open', date: null }));
    expect(ids(campDates([], DEC, rows).open)).toEqual(['one', 'two']);
  });

  it('keeps the checked provider entry when a subset opened on its own date', () => {
    const camps = [
      camp('one', 'p', [milestone('2026-08-27')]),
      camp('two', 'p', [milestone('2026-08-27')]),
      camp('three', 'p', [], null, 'available'),
    ];
    const rows = [row('p', { name: 'Provider p', kind: 'open', date: null })];
    expect(ids(campDates(camps, DEC, rows).open)).toEqual(['p']);
  });

  it('links a provider-wide announcement to the directory when there are several programs', () => {
    const camps = [camp('art', 'p', []), camp('music', 'p', [])];
    const { ahead } = campDates(camps, DEC, [row('p', { kind: 'news' })]);
    expect(ahead[0].href).toBe('/camps?q=Provider%20p');
  });

  it('removes only the individually checked program from a shared opening', () => {
    const camps = ['one', 'two'].map((slug) => camp(slug, 'p', [milestone('2026-08-27')]));
    const rows = [row('p', { camp: 'one', name: 'One', kind: 'open', date: null })];
    expect(campDates(camps, DEC, rows).open).toMatchObject([
      { href: '/camps/one', listed: true },
      { href: '/camps/two', listed: false, date: '2026-08-27', note: null },
    ]);
  });

  it('links a provider-wide notice directly to its only listed program', () => {
    const { ahead } = campDates([camp('only', 'p', [])], DEC, [row('p', { kind: 'news' })]);
    expect(ahead[0].href).toBe('/camps/only');
  });

  it('keeps a separately opened group with the same provider name in either order', () => {
    for (const other of ['2027-01-03', '2027-01-15']) {
      const camps = [
        camp('one', 'p', [milestone('2027-01-06')]),
        camp('two', 'p', [milestone(other)]),
        camp('three', 'p', [milestone(other)]),
      ];
      const rows = [row('p', { name: 'Provider p', camp: 'one', date: '2027-01-06' })];
      const { open } = campDates(camps, at('2027-01-20T12:00:00-05:00'), rows);
      expect(open.map((r) => r.date).sort()).toEqual(['2027-01-06', other].sort());
    }
  });

  it('never borrows a sibling’s opening when a checked program has only a close date', () => {
    const rows = [row('p', { camp: 'inspire', date: '2027-01-06' })];
    const deadline = milestone('2027-03-04', { kind: 'closes' });
    for (const registration of [[deadline], [milestone('2027-01-06'), deadline]]) {
      const camps = [
        camp('inspire', 'p', registration),
        camp('other', 'p', [milestone('2027-01-06')], null, 'available'),
      ];
      const { open } = campDates(camps, at('2027-03-05T12:00:00-05:00'), rows);
      expect(open.map((r) => r.href)).toEqual(['/camps/other']);
    }
  });

  it('uses the checked public deadline on cards, calendars and the open list through its last minute', () => {
    const date = '2027-03-04';
    const rows = [
      row('p', { camp: 'inspire', date: '2027-01-06' }),
      row('close', { provider: 'p', camp: 'inspire', kind: 'deadline', time: '17:00', date }),
    ];
    for (const kind of ['closes', 'deadline'] as const) {
      const c = camp('inspire', 'p', [
        milestone('2027-01-06'),
        milestone(date, { kind }),
        milestone(date, { kind, audience: 'member' }),
      ]);
      c.card = withListedTimes(c.card as CampCard, 'p', c.slug, rows);
      expect(c.card.registration.map((m) => m.time)).toEqual([null, '17:00', null]);
      const before = campDates([c], at('2027-03-04T17:00:59-05:00'), rows);
      expect(ids(before.open)).toEqual(['p']);
      expect(before.calendar.find((r) => r.id === 'close')?.time).toBe('17:00');
      const end = at('2027-03-04T17:01:00-05:00');
      expect(registrationLine(c.card, false, end).status).toBe('full');
      expect(campDates([c], end, rows).open).toEqual([]);
    }
  });

  it('does not keep a closed application open just because another program is open', () => {
    const camps = [
      camp('accelerator', 'p', [], null, 'available'),
      camp('inspire', 'p', [
        milestone('2027-01-06', { text: 'Applications open' }),
        milestone('2027-03-04', { kind: 'closes', time: '17:00', precision: 'datetime' }),
      ]),
    ];
    const rows = [row('p', { camp: 'inspire', date: '2027-01-06', time: '00:00' })];
    const open = (time: string) => ids(campDates(camps, at(time), rows).open);
    expect(open('2027-01-06T00:00:00-05:00')).toEqual(['p', 'p-open']);
    expect(open('2027-03-04T17:00:59.999-05:00')).toEqual(['p', 'p-open']);
    expect(open('2027-03-04T17:01:00-05:00')).toEqual(['p-open']);
  });

  it('ends a deadline at its stated time', () => {
    const dates = [
      milestone('2027-06-21', { kind: 'deadline', time: '17:00', precision: 'datetime' }),
    ];
    const count = (time: string) => campDates([camp('c', 'c', dates)], at(time), []).ahead.length;
    expect([count('2027-06-21T16:00:00-04:00'), count('2027-06-21T18:00:00-04:00')]).toEqual([
      1, 0,
    ]);
  });

  it('keeps past dates in the calendar, and leaves out guesses and bare months', () => {
    const rows = [
      row('past'),
      row('guess', { unsure: true }),
      row('month', { month: true }),
      row('now', { kind: 'open', date: null }),
    ];
    expect(ids(campDates([], at('2027-06-01T12:00:00-04:00'), rows).calendar)).toEqual(['past']);
  });

  it('adds sure public dates from the directory, one line per provider and day', () => {
    const { ahead } = campDates(
      [
        camp('one', 'p', [milestone('2027-01-11')]),
        camp('two', 'p', [milestone('2027-01-11')]),
        camp('unsure', 'q', [milestone('2027-01-12', { confidence: 'low' })]),
        camp('members', 'r', [milestone('2027-01-12', { audience: 'member' })]),
        camp('expected', 's', [milestone('2027-01-12', { certainty: 'expected' })]),
      ],
      DEC,
      []
    );
    expect(ahead).toMatchObject([
      {
        name: 'Provider p',
        date: '2027-01-11',
        note: 'one and two',
        href: '/camps?q=Provider%20p',
      },
    ]);
  });

  it("shows a day both have once, in the file's words, and every other day too", () => {
    const camps = [
      camp('a', 'a', [
        milestone('2027-02-01', { time: '09:00', precision: 'datetime' }),
        milestone('2027-02-05'),
      ]),
      camp('city', 'city', [milestone('2027-03-01')]),
    ];
    const rows = [
      row('a-row', { provider: 'a' }),
      row('city-row', { provider: 'city', kind: 'news' }),
    ];
    const { ahead } = campDates(camps, DEC, rows);
    expect(ahead.map(({ time }) => time)).toEqual([null, '09:00', null, null]);
    expect(ids(ahead)).toEqual([
      'city-row',
      'a-row',
      'a-opens-2027-02-05',
      'city-opens-2027-03-01',
    ]);
  });

  it('keeps an opening with no time ahead through its day, and a run of days to its last', () => {
    const rows = [row('a'), row('b', { kind: 'early', end: '2027-02-02' })];
    const on = (time: string) => ids(campDates([], at(time), rows).ahead);
    expect(on('2027-02-01T20:00:00-05:00')).toEqual(['a', 'b']);
    expect(on('2027-02-02T20:00:00-05:00')).toEqual(['b']);
    expect(on('2027-02-03T00:01:00-05:00')).toEqual([]);
  });

  it('lists a camp that says it is open, with no date, in place of a guess or last year', () => {
    const rows = [row('y', { unsure: true, later: 'Guess.' }), row('n', { kind: 'news' })];
    const camps = [
      camp('y-camp', 'y', [], null, 'available'),
      camp('n-camp', 'n', [], null, 'available'),
      camp('art', 'art', [], '2026-02-09', 'available'),
    ];
    const { ahead, open, waiting } = campDates(camps, DEC, rows);
    expect(ids(ahead)).toEqual(['n']);
    expect(ids(open).sort()).toEqual(['art-open', 'n-open', 'y-open']);
    expect(waiting).toEqual([]);
  });

  it('leaves out a camp whose every program is full or waitlisted', () => {
    const past = [milestone('2026-09-01')];
    const full = [
      camp('one', 'p', past, null, 'waitlist'),
      camp('two', 'p', past, null, 'waitlist'),
    ];
    const rows = [row('p', { kind: 'open', date: null })];
    expect(campDates(full, DEC, []).open).toEqual([]);
    expect(campDates(full, DEC, rows).open).toEqual([]);
    expect(ids(campDates([full[0], camp('two', 'p', [])], DEC, rows).open)).toEqual(['p']);
  });

  it('drops a hand-checked "open" with no date once nobody has checked it in 90 days', () => {
    const rows = [row('p', { kind: 'open', date: null })];
    const open = (time: string, camps: Camp[] = []) => ids(campDates(camps, at(time), rows).open);
    expect(open('2027-03-01T12:00:00-05:00')).toEqual(['p']);
    expect(open('2027-04-15T12:00:00-04:00')).toEqual([]);
    const still = [camp('one', 'p', [], null, 'available')];
    expect(open('2027-04-15T12:00:00-04:00', still)).toEqual(['p']);
  });

  it('drops a hand-checked opening once registration has closed again', () => {
    const closed = [milestone('2027-01-07', { kind: 'closes' }), milestone('2027-01-13')];
    const open = (rows: ListedDate[], time: string, camps = [camp('c', 'c', closed)]) =>
      ids(campDates(camps, at(time), rows).open);
    const undated = [row('c', { kind: 'open', date: null })];
    const dated = [row('c', { date: '2027-01-01' })];
    for (const rows of [undated, dated]) {
      expect(open(rows, '2027-01-05T12:00:00-05:00')).toEqual(['c']);
      expect(open(rows, '2027-01-10T12:00:00-05:00')).toEqual([]);
    }
  });

  it('drops it the hour registration closes, and whatever an unsure sibling says', () => {
    const closes = milestone('2027-01-07', {
      kind: 'closes',
      time: '17:00',
      precision: 'datetime',
    });
    const rows = [row('c', { date: '2027-01-07', time: '09:00' })];
    const open = (time: string, camps: Camp[], listed = rows) =>
      ids(campDates(camps, at(time), listed).open);
    const reopens = [camp('c', 'c', [closes, milestone('2027-01-13')])];
    expect(open('2027-01-07T12:00:00-05:00', reopens)).toEqual(['c']);
    expect(open('2027-01-07T18:00:00-05:00', reopens)).toEqual([]);
    const unsure = camp('b', 'c', [milestone('2027-01-02', { confidence: 'medium' })]);
    expect(
      open(
        '2027-01-10T12:00:00-05:00',
        [camp('a', 'c', [closes]), unsure],
        [row('c', { date: '2027-01-01' })]
      )
    ).toEqual([]);
  });

  it('lists an open program whose sibling has a date but is closed or still ahead', () => {
    const bike = camp('bike', 'p', [], null, 'available');
    const closed = [milestone('2026-10-31'), milestone('2026-12-01', { kind: 'closes' })];
    for (const sibling of [closed, [milestone('2027-02-01')]])
      expect(ids(campDates([camp('road', 'p', sibling), bike], DEC, []).open)).toEqual(['p-open']);
  });

  it('needs more than an old, unsure opening to keep a hand-checked one past 90 days', () => {
    const rows = [row('c', { kind: 'open', date: null })];
    const unsure = [camp('c', 'c', [milestone('2026-09-01', { confidence: 'medium' })])];
    expect(campDates(unsure, at('2027-04-15T12:00:00-04:00'), rows).open).toEqual([]);
  });

  it('takes the time from whichever program states one, midnight too', () => {
    const at0 = milestone('2027-02-01', { time: '00:00', precision: 'datetime' });
    const camps = [camp('one', 'p', [milestone('2027-02-01')]), camp('two', 'p', [at0])];
    expect(campDates(camps, DEC, [row('p')]).ahead.map(({ time }) => time)).toEqual(['00:00']);
  });

  it('calls applications by their name', () => {
    const says = (text: string) => camp('c', 'c', [milestone('2027-02-01', { text })]);
    const what = (text: string, time: string) => {
      const { ahead, open } = campDates([says(text)], at(time), []);
      return [...ahead, ...open].map((date) => date.what);
    };
    const text = 'Camper applications will be available February 1. This is not a registration.';
    expect(what(text, '2026-12-23T12:00:00-05:00')).toEqual(['Applications open']);
    expect(what(text, '2027-02-02T12:00:00-05:00')).toEqual(['Applications opened Feb 1']);
    expect(what('Apply by February 1', '2026-12-23T12:00:00-05:00')).toEqual(['Applications open']);
    expect(what('Registration and applications open', '2026-12-23T12:00:00-05:00')).toEqual([
      'Registration opens',
    ]);
  });

  it('names a lottery, and lists a closing day the file has once', () => {
    const camps = [
      camp('l', 'l', [
        milestone('2027-02-03', { audience: 'lottery' }),
        milestone('2027-02-10', { audience: 'lottery', kind: 'closes' }),
      ]),
      camp('c', 'c', [milestone('2027-02-04', { kind: 'closes' })]),
    ];
    const rows = [row('c', { kind: 'deadline', date: '2027-02-04', what: 'Applications close' })];
    expect(campDates(camps, DEC, rows).ahead.map(({ what }) => what)).toEqual([
      'Lottery opens',
      'Applications close',
      'Lottery closes',
    ]);
  });

  it('lists last year for a camp with no 2027 date', () => {
    const { waiting } = campDates(
      [
        camp('art', 'art', [], '2026-02-09'),
        camp('has', 'has', [milestone('2027-02-01')], '2026-02-01'),
      ],
      DEC,
      []
    );
    expect(waiting).toMatchObject([{ href: '/camps/art', text: 'Last year: Feb 9, 10 AM' }]);
  });
});

describe('data/camps/dates.json', () => {
  const rows = listed as ListedDate[];
  it('uses a published midnight and ignores guesses and other programs', () => {
    const enrich = (time: string | null, extra: Partial<ListedDate> = {}) => {
      const date = '2027-01-06';
      const entry = row('p', { camp: 'inspire', date, time: '00:00', ...extra });
      const card = camp('inspire', 'p', [
        milestone(date, { time, precision: time ? 'datetime' : 'date' }),
      ]).card as CampCard;
      return withListedTimes(card, 'p', 'inspire', [entry]);
    };
    const card = enrich(null);
    expect(card.registration[0]).toMatchObject({ time: '00:00', precision: 'datetime' });
    expect(registrationLine(card, false, at('2027-01-06T00:00:00-05:00')).status).toBe('opened');
    expect(enrich(null, { camp: 'other' }).registration[0].time).toBeNull();
    expect(enrich('09:30').registration[0].time).toBe('09:30');
    expect(enrich(null, { unsure: true }).registration[0].time).toBeNull();
  });

  it('has unique ids, real dates and https links', () => {
    expect(new Set(ids(rows)).size).toBe(rows.length);
    const providers = new Set(providerList.providers.map(({ key }) => key));
    for (const { id, provider, date, end, kind, url, time, what, month, unsure, read } of rows) {
      expect(providers, id).toContain(provider);
      if (end) expect(end > date!, id).toBe(true);
      expect(url, id).toMatch(/^https:\/\//);
      expect(date === null, id).toBe(kind === 'open');
      for (const day of [read, date, end]) {
        if (day) expect(validDate(day), id).toBe(day);
      }
      if (time) expect(validTime(time), id).toBe(time);
      if (kind === 'opens') expect(what, id).toMatch(/open/);
      if (kind === 'opens' && !month) expect(what, id).toContain(unsure ? 'open' : 'opens');
    }
  });
});

it('runs a calendar event of several days through its last', () => {
  const [event] = campDates([], DEC, [row('a', { end: '2027-02-02' })]).ahead;
  const text = calendarText(event);
  const { date, end } = { date: event.date!, end: event.end };
  const file = calendarFile('x', [
    dateEvent({ uid: 'u', ...text, url: 'https://x', date, end }, null, DEC),
  ]);
  expect(file).toContain('DTSTART;VALUE=DATE:20270201\r\nDTEND;VALUE=DATE:20270203');
  expect(googleDateUrl({ ...text, date, end }, null)).toContain('20270201%2F20270203');
});

it('makes a timed calendar event with two reminders', () => {
  const [event] = campDates([], DEC, [row('a', { time: '09:00' })]).ahead;
  const text = calendarText(event);
  const file = calendarFile('x', [
    dateEvent({ uid: 'u', ...text, url: 'https://x', date: event.date! }, event.time, DEC),
  ]);
  expect(file).toContain('DTSTART:20270201T140000Z');
  expect(file).toContain('SUMMARY:a: registration opens');
  expect(file.match(/BEGIN:VALARM/g)).toHaveLength(2);
});
