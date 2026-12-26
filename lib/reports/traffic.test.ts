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
    expect(isNotable(weeks(13750, 12670))).toBe(false);
    expect(isNotable(weeks(6658, 12917))).toBe(true);
    expect(isNotable(weeks(31223, 13750))).toBe(true);
    expect(isNotable(weeks(500, 650))).toBe(false);
  });
});
