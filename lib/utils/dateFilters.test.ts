import { describe, expect, it } from 'vitest';
import { dayHeading, getWeekendDays } from './dateFilters';

describe('dayHeading', () => {
  it("goes by Asheville's date, not the reader's", () => {
    // 9 PM on Friday in Asheville, and already Saturday where this runs
    const friday = new Date('2026-12-26T02:00:00Z');
    expect(friday.getDate()).toBe(26);
    expect(dayHeading(friday, '2026-12-23')).toBe('Fri, Dec 25, 2026');
    expect(dayHeading(friday, '2026-12-24')).toBe('Tomorrow, Dec 25');
    expect(dayHeading(friday, '2026-12-25')).toBe('Today, Dec 25');
  });
});

describe('getWeekendDays', () => {
  it('is the coming weekend from Monday to Thursday, and the one under way after that', () => {
    const weekend = ['2026-12-25', '2026-12-26', '2026-12-27'];
    for (const today of ['2026-12-21', '2026-12-24', ...weekend]) {
      expect(getWeekendDays(today)).toEqual(weekend);
    }
    expect(getWeekendDays('2026-12-28')[0]).toBe('2027-01-01');
  });

  it('spans a new month', () => {
    expect(getWeekendDays('2027-01-28')).toEqual(['2027-01-29', '2027-01-30', '2027-01-31']);
    expect(getWeekendDays('2027-02-28')).toEqual(['2027-02-26', '2027-02-27', '2027-02-28']);
    expect(getWeekendDays('2027-04-29')).toEqual(['2027-04-30', '2027-05-01', '2027-05-02']);
  });
});
