import { describe, expect, it } from 'vitest';
import { isNotable, lastTwoWeeks, type TrafficWeeks } from './traffic';

const weeks = (before: number, after: number) =>
  ({ before: { visitors: before }, after: { visitors: after } }) as TrafficWeeks;

describe('traffic report', () => {
  it('compares the last full Monday-to-Sunday week with the one before', () => {
    const weeksTo = { start: '2026-12-07', middle: '2026-12-14', end: '2026-12-20' };
    expect(lastTwoWeeks('2026-12-21')).toEqual(weeksTo);
    expect(lastTwoWeeks('2026-12-27')).toEqual(weeksTo);
  });

  it('posts only for a big move, both as a share and in visitors', () => {
    expect(isNotable(weeks(945, 710))).toBe(true);
    expect(isNotable(weeks(557, 710))).toBe(true);
    expect(isNotable(weeks(557, 510))).toBe(false);
    // 200 visitors, but only 10%
    expect(isNotable(weeks(2000, 2200))).toBe(false);
    // 30%, but only 90 visitors
    expect(isNotable(weeks(300, 390))).toBe(false);
  });
});
