import { describe, expect, it } from 'vitest';
import { getWeekendDays } from './dateFilters';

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
