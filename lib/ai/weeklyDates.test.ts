import { expect, it } from 'vitest';
import { adjacentWeeks } from './weeklyDates';
const start = new Date('2027-03-10T00:30:00Z');
const matches = (...times: string[]) =>
  adjacentWeeks(
    start,
    times.map((time) => ({ startDate: new Date(time) }))
  ).length;
it('counts distinct weeks around the target on the Eastern calendar across DST', () => {
  expect(matches('2027-03-03T00:30Z', '2027-03-16T23:30Z', '2027-03-16T23:40Z')).toBe(2);
});
it('ignores same-day copies, multi-night runs, fortnightly and monthly repeats', () => {
  expect(
    matches(
      '2027-03-10T00:30Z',
      '2027-03-11T00:30Z',
      '2027-03-12T00:30Z',
      '2027-03-23T23:30Z',
      '2027-04-06T23:30Z'
    )
  ).toBe(0);
});
