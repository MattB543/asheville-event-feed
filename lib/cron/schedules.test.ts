import { it, expect } from 'vitest';
import { missedSchedules } from './schedules';

it('checks all configured jobs, including weekly jobs outside a short report', () => {
  const result = missedSchedules([], new Date('2026-12-27T11:16Z'), 1);
  expect(result).toContainEqual(
    expect.stringContaining(
      'playlist: 1 missing scheduled success(es), latest due 2026-12-20T11:00'
    )
  );
  expect(result).toContainEqual(expect.stringContaining('scrape: 4 missing'));
  expect(result).toContainEqual(expect.stringContaining('food-trucks: 3 missing'));
});
it('a later manual run cannot fill a previous gap, while a late start gets grace', () => {
  const check = (times: string[]) =>
    missedSchedules(
      times.map((t) => ({ job_name: 'scrape', started_at: new Date('2026-12-27T' + t + 'Z') })),
      new Date('2026-12-27T12:15Z'),
      1,
      [{ path: '/api/cron/scrape', schedule: '0 0,6 * * *' }]
    );
  expect(check(['00:05', '09:00'])).toHaveLength(1);
  expect(check(['00:05', '06:15'])).toEqual([]);
});

it('does not report a missed job before its first scheduled run', () => {
  const check = (now: string) =>
    missedSchedules([], new Date(now), 14).filter((p) =>
      /^(traffic-report|food-truck-logos):/.test(p)
    );
  expect(check('2026-12-27T22:00Z')).toEqual([]);
  expect(check('2026-12-28T13:35Z')).toHaveLength(1);
  expect(check('2026-12-28T14:35Z').every((p) => p.includes('1 missing'))).toBe(true);
  expect(check('2026-12-28T14:35Z')).toHaveLength(2);
});
