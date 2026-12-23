import { describe, expect, it } from 'vitest';
import { calendarFile, dateEvent } from '@/app/api/camps/ics';
import listed from '@/data/camps/dates.json';
import { calendarText, campDates, type ListedDate } from './dates';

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
  lastYear: string | null = null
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
    availability: null,
    season: { year: 2027, status: 'posted', start: null, end: null, text: null },
    sessions: [],
  } as unknown as Camp['card'],
});

const row = (id: string, extra: Partial<ListedDate> = {}): ListedDate => ({
  id,
  name: id,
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
  it('moves an opening to "Open now" at its own time, Eastern', () => {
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

  it('moves a directory opening to "Open now", until the camp says it has closed', () => {
    const dates = [milestone('2027-02-01'), milestone('2027-04-30', { kind: 'closes' })];
    const camps = [camp('p-camp', 'p', dates)];
    expect(campDates(camps, at('2027-02-02T12:00:00-05:00'), []).open).toHaveLength(1);
    expect(campDates(camps, at('2027-05-02T12:00:00-04:00'), []).open).toEqual([]);
  });

  it('never calls an opening for some families "Open now"', () => {
    const rows = [row('e', { kind: 'early' })];
    const after = campDates([], at('2027-02-02T12:00:00-05:00'), rows);
    expect([after.ahead, after.open]).toEqual([[], []]);
  });

  it('shows the latest opening of a camp that opens in parts', () => {
    const rows = [
      row('weeks', { name: 'Museum', kind: 'open', date: null }),
      row('days', { name: 'Museum', what: 'Registration opens for single days' }),
    ];
    const { open } = campDates([], at('2027-02-02T12:00:00-05:00'), rows);
    expect(open.map(({ what }) => what)).toEqual(['Registration opened Feb 1 for single days']);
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

  it('lets the file win for a provider it has an opening for, but not for a "news" day', () => {
    const camps = [
      camp('a', 'a', [milestone('2027-02-05')]),
      camp('city', 'city', [milestone('2027-03-01')]),
    ];
    const rows = [row('a-row', { camp: 'a' }), row('city-row', { camp: 'city', kind: 'news' })];
    expect(ids(campDates(camps, DEC, rows).ahead)).toEqual([
      'a-row',
      'city-row',
      'city-opens-2027-03-01',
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
  it('has unique ids, real dates and https links', () => {
    expect(new Set(ids(rows)).size).toBe(rows.length);
    for (const { id, date, kind, url, time, what, month, unsure } of rows) {
      expect(url, id).toMatch(/^https:\/\//);
      expect(date === null, id).toBe(kind === 'open');
      if (date) expect(new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10), id).toBe(date);
      if (time) expect(time, id).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
      if (kind === 'opens') expect(what, id).toMatch(/open/);
      if (kind === 'opens' && !month && !unsure) expect(what, id).toContain('opens');
      if (kind === 'opens' && !month) expect(what, id).toContain(unsure ? 'open' : 'opens');
    }
  });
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
