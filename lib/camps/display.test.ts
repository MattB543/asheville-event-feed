import { describe, expect, it } from 'vitest';
import { seasonStartEvent } from '@/app/api/camps/ics';
import type { CampListing } from '@/lib/db/queries/camps';
import type { CampCard, Milestone, Session } from './contract';
import {
  cleanCard,
  currentAvailability,
  opensAfterStart,
  registrationLine,
  reminderDates,
  seasonStart,
  toCardData,
} from './display';

const milestone = (over: Partial<Milestone>) =>
  ({
    kind: 'opens',
    audience: 'public',
    year: 2027,
    date: '2027-01-12',
    time: null,
    precision: 'date',
    confidence: 'high',
    certainty: 'announced',
    text: 'Registration opens January 12',
    ...over,
  }) as Milestone;

const now = new Date('2026-12-27T12:00:00-05:00');

function listing(sessions: Session[], registration: Milestone[] = []): CampListing {
  const card = cleanCard({
    name: 'Adventure Camp',
    description: '',
    categories: [],
    type: 'day',
    season: { year: 2027, status: 'coming_soon', start: null, end: null, text: null },
    prices: [],
    sessions,
    registration,
  } as unknown as CampCard);
  return { card, sites: [], providerName: 'Outdoors', confirmed: false } as unknown as CampListing;
}

const week = (start: string, end: string, extra: Partial<Session> = {}) =>
  ({ start, end, year: Number(start.slice(0, 4)), ...extra }) as Session;

describe('session dates', () => {
  const old = week('2026-07-27', '2026-07-30');
  const first = week('2027-06-14', '2027-06-18');

  it('labels the only known schedule with its own year and skips a first-day reminder', () => {
    const camp = listing([old]);
    expect(toCardData(camp, now).season).toEqual({ year: 2026, text: 'Jul 27 – Jul 30' });
    expect(seasonStartEvent(camp, now)).toBeNull();
  });

  it('uses the first current session in the feed and calendar, and counts only that summer', () => {
    const camp = listing([old, week('2027-07-12', '2027-07-16'), first]);
    expect(toCardData(camp, now).season).toEqual({ year: 2027, text: 'Jun 14 – Jul 16 · 2 weeks' });
    expect(toCardData(camp, now).rows.map((r) => r.start)).toEqual(['2027-07-12', '2027-06-14']);
    expect(seasonStart(camp.card)?.date).toBe(first.start);
    expect(seasonStartEvent(camp, now)).toContain('DTSTART;VALUE=DATE:20270614');
  });

  it('treats every listed week being waitlisted differently from one unknown week', () => {
    const waiting = { ...first, status: 'waitlist' as const };
    const line = (weeks: Session[]) => registrationLine(listing(weeks).card, false, now);
    expect(line([old, waiting])).toMatchObject({
      status: 'full',
      text: '2027: all listed sessions waitlisted',
    });
    expect(line([waiting, week('2027-07-12', '2027-07-16')]).status).toBe('not_announced');
    expect(line([{ ...old, status: 'full' }]).status).toBe('not_announced');
  });

  it('uses actual dates when the session year is mislabeled, keeping another site’s fallback', () => {
    const camp = listing([
      { ...old, site: 'North' },
      { ...first, site: 'North', year: 2026 },
      { ...old, site: 'South' },
    ]);
    const data = toCardData(camp, now);
    expect(data.season).toEqual({ year: 2027, text: 'Jun 14 – Jun 18' });
    expect(data.rows.map((r) => r.start)).toEqual([first.start, old.start]);
  });

  it('prefers a known time to an untimed session on the same day', () => {
    const timed = { ...first, hours: { start: '09:00', end: null, text: null } };
    expect(seasonStart(listing([first, timed]).card)?.time).toBe('09:00');
  });
});

it('keeps the early rate cutoff out of public closures and preserves its own reminder', () => {
  const opens = milestone({ date: '2026-12-07' });
  const early = milestone({
    kind: 'closes',
    date: '2027-01-31',
    text: 'Early Registration Period: Dec 7 – Jan 31',
  });
  const final = milestone({
    kind: 'closes',
    date: '2027-05-01',
    text: 'Registration closes May 1',
  });
  const { card } = listing([], [opens, early, final]);
  expect(reminderDates(card, now).map((date) => date.date)).toEqual([final.date]);
  expect(reminderDates(card, now, ['early_bird']).map((date) => date.date)).toEqual([early.date]);
  expect(registrationLine(card, false, new Date('2027-02-01T12:00:00Z')).status).toBe('opened');
  expect(registrationLine(card, false, new Date('2027-05-02T12:00:00Z')).status).toBe('full');
});

it('labels an application opening consistently on cards and reminder menus', () => {
  const { card } = listing([], [milestone({ text: 'Applications open January 12' })]);
  expect(registrationLine(card, false, now).text).toBe('Applications open Jan 12, 2027');
  expect(reminderDates(card, now)[0].label).toBe('Applications open Jan 12');
});

describe('cleanCard', () => {
  const kept = (registration: Milestone[]) =>
    cleanCard({
      season: { year: 2027, start: '2027-06-14', end: '2027-08-06' },
      hours: null,
      extended_care: null,
      sessions: [],
      last_year_registration_opened: null,
      registration,
    } as unknown as CampCard).registration.map(({ text }) => text);

  it('keeps an opening for a later week once the first has begun', () => {
    const card = {
      season: { year: 2027, start: '2027-06-14', end: '2027-07-23' },
      sessions: ['2027-06-14', '2027-07-19'].map((start) => ({ year: 2027, start, end: start })),
    } as unknown as CampCard;
    expect(opensAfterStart(milestone({ date: '2027-06-19' }), card)).toBe(false);
    expect(opensAfterStart(milestone({ date: '2027-07-20' }), card)).toBe(true);
  });

  it('leaves out an opening after camp starts, and dates for paying', () => {
    const due = (text: string) => milestone({ kind: 'deadline', date: '2027-04-30', text });
    expect(
      kept([
        milestone({}),
        milestone({ date: '2027-08-17', text: '2027 registration opens August 17' }),
        due('April 30, 2027: tuition due in full'),
        due('February 27, 2027: nonrefundable deposits due'),
        due('Applications and deposits are due April 30'),
        due('Register by April 30 for $50 off tuition'),
      ])
    ).toEqual([
      'Registration opens January 12',
      'Applications and deposits are due April 30',
      'Register by April 30 for $50 off tuition',
    ]);
  });
});

describe('currentAvailability', () => {
  const says = (text: string) =>
    currentAvailability({
      season: { year: 2026 },
      availability: { status: 'available', scope: null, text },
    } as unknown as CampCard) !== null;

  it('believes a 2026 card about 2027 only when it says 2027 is open', () => {
    for (const text of [
      'Now enrolling for summer 2027',
      'Summer 2027 registration is OPEN!',
      'Summer 2027: Registration is OPEN!',
      '2026 is over. Spaces are available for 2027.',
      'Summer 2027 registration is now open and will close May 1.',
      'Day Camp Registration 2027- Is Now Open!',
      '2027 Registration Open',
    ])
      expect(says(text), text).toBe(true);
    for (const text of [
      '2026 registration is open. Check back in January 2027 for the next season.',
      'Registration for 2027 opens in January',
      'Summer 2027 registration will open soon',
      'Summer 2027 registration is not open yet',
      '2026 registration is open. Summer 2027 registration open date coming soon.',
      'Summer 2026 registration is open. Summer 2027 registration dates to be announced.',
      'Summer 2026 registration is open, 2027 is next',
      'Registration is open',
    ])
      expect(says(text), text).toBe(false);
  });
});
