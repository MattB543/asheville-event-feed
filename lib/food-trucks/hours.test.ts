import { describe, expect, it } from 'vitest';
import {
  addDays,
  currentHours,
  easternNow,
  hoursOn,
  isHoliday,
  isOpenNow,
  isOverdue,
  isRealDate,
  isStopOpenNow,
  reopensOn,
  spotHoursOn,
  weekdayOf,
} from './hours';

// 2026-12-18 is a Friday
const HOURS = [
  { day: 5, open: '17:00', close: '01:00' },
  { day: 5, open: '11:00', close: '14:00' },
  { day: 0, open: '12:00', close: '18:00' },
];

describe('dates', () => {
  it('reads the clock in Eastern time', () => {
    expect(easternNow(new Date('2026-12-19T04:59:00Z'))).toEqual({
      date: '2026-12-18',
      time: '23:59',
    });
    expect(easternNow(new Date('2026-07-01T04:00:00Z'))).toEqual({
      date: '2026-07-01',
      time: '00:00',
    });
  });

  it('counts days over a month end and a clock change', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-13', 2)).toBe('2027-03-15');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(weekdayOf('2026-12-18')).toBe(5);
    expect(weekdayOf('2026-12-20')).toBe(0);
  });

  it('knows a real date from one typed into the address bar', () => {
    expect(isRealDate('2026-12-24')).toBe(true);
    for (const date of ['2026-02-30', '2026-13-01', '2026-12-3', '2026-12-24x', 'tomorrow', '']) {
      expect(isRealDate(date)).toBe(false);
    }
  });
});

describe('opening hours', () => {
  it('lists the periods that begin on a date', () => {
    expect(hoursOn(HOURS, '2026-12-18').map((period) => period.open)).toEqual(['11:00', '17:00']);
    expect(hoursOn(HOURS, '2026-12-19')).toEqual([]);
  });

  it.each([
    ['2026-12-18', '10:59', false],
    ['2026-12-18', '11:00', true],
    ['2026-12-18', '14:00', false],
    ['2026-12-18', '00:30', false], // Thursday night, not Friday's late close
    ['2026-12-18', '23:59', true],
    ['2026-12-19', '00:59', true],
    ['2026-12-19', '01:00', false],
    ['2026-12-19', '17:30', false],
  ])('on %s at %s, open is %s', (date, time, open) => {
    expect(isOpenNow(HOURS, { date, time })).toBe(open);
  });

  it('handles a close at midnight and a place that never closes', () => {
    const untilMidnight = [{ day: 5, open: '17:00', close: '00:00' }];
    expect(isOpenNow(untilMidnight, { date: '2026-12-18', time: '23:30' })).toBe(true);
    expect(isOpenNow(untilMidnight, { date: '2026-12-19', time: '00:00' })).toBe(false);
    const always = [{ day: 5, open: '00:00', close: '00:00' }];
    expect(isOpenNow(always, { date: '2026-12-18', time: '13:00' })).toBe(true);
    expect(isOpenNow(always, { date: '2026-12-19', time: '00:00' })).toBe(false);
  });

  it('says a dated stop is on only when both its times are known', () => {
    const now = { date: '2026-12-19', time: '00:30' };
    expect(isStopOpenNow({ date: '2026-12-18', start: '18:00', end: '01:00' }, now)).toBe(true);
    expect(isStopOpenNow({ date: '2026-12-18', start: '18:00', end: '23:00' }, now)).toBe(false);
    expect(isStopOpenNow({ date: '2026-12-19', start: '00:00', end: null }, now)).toBe(false);
  });
});

describe('days the usual hours don’t hold', () => {
  it('says when a spot on a break opens again: its first day with hours', () => {
    const spot = {
      name: 'The lot',
      address: null,
      town: null,
      lat: null,
      lng: null,
      hours: HOURS,
      closed: [
        { from: '2026-12-18', to: '2026-12-21' },
        { from: '2027-01-01', to: '2027-04-30' },
      ],
      sourceUrl: '',
      checkedOn: '2026-12-01',
    };
    expect(reopensOn(spot, '2026-12-17')).toBeNull();
    expect(reopensOn(spot, '2026-12-18')).toBe('2026-12-25');
    expect(reopensOn(spot, '2026-12-22')).toBeNull();
    expect(reopensOn(spot, '2027-04-30')).toBe('2027-05-02');
    // No hours published: the day after the break
    expect(reopensOn({ ...spot, hours: [] }, '2026-12-21')).toBe('2026-12-22');
  });

  it('closes a usual spot for its break, both ends included', () => {
    const spot = {
      name: 'The lot',
      address: null,
      town: null,
      lat: null,
      lng: null,
      hours: HOURS,
      closed: [{ from: '2026-12-18', to: '2026-12-25' }],
      sourceUrl: '',
      checkedOn: '2026-12-01',
    };
    expect(spotHoursOn(spot, '2026-12-11')).toHaveLength(2);
    expect(spotHoursOn(spot, '2026-12-18')).toEqual([]);
    expect(spotHoursOn(spot, '2026-12-25')).toEqual([]);
    expect(spotHoursOn(spot, '2027-01-01')).toHaveLength(2);
  });

  it('stops using hours after the last day they are good for', () => {
    const spot = {
      name: 'The lot',
      address: null,
      town: null,
      lat: null,
      lng: null,
      hours: HOURS,
      hoursUntil: '2026-12-18',
      sourceUrl: '',
      checkedOn: '2026-12-01',
    };
    expect(spotHoursOn(spot, '2026-12-18')).toHaveLength(2);
    expect(spotHoursOn(spot, '2026-12-25')).toEqual([]);
    expect(currentHours(spot, '2026-12-19')).toEqual([]);
  });

  it('knows the holidays', () => {
    const days = [
      '2026-12-25',
      '2027-01-01',
      '2026-11-26',
      '2027-11-25',
      '2026-11-19',
      '2026-12-26',
    ];
    expect(days.map(isHoliday)).toEqual([true, true, true, true, false, false]);
  });
});

it('calls the schedules overdue before the first check and 36 hours after the last', () => {
  const now = new Date('2026-12-20T15:00:00Z');
  expect(isOverdue(null, now)).toBe(true);
  expect(isOverdue('2026-12-19T03:01:00.000Z', now)).toBe(false);
  expect(isOverdue('2026-12-19T02:59:00.000Z', now)).toBe(true);
});
