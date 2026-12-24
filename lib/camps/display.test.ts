import { describe, expect, it } from 'vitest';
import type { CampCard, Milestone } from './contract';
import { cleanCard, currentAvailability } from './display';

const milestone = (over: Partial<Milestone>) =>
  ({
    kind: 'opens',
    audience: 'public',
    year: 2027,
    date: '2027-01-12',
    time: null,
    precision: 'date',
    text: 'Registration opens January 12',
    ...over,
  }) as Milestone;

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
    ])
      expect(says(text), text).toBe(true);
    for (const text of [
      '2026 registration is open. Check back in January 2027 for the next season.',
      'Registration for 2027 opens in January',
      'Summer 2027 registration will open soon',
      'Registration is open',
    ])
      expect(says(text), text).toBe(false);
  });
});
