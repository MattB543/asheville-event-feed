import { describe, expect, it } from 'vitest';
import { eventPageNotice, eventPageState } from './pageState';

const TODAY = '2026-12-21';
const event = (startDate: string, more: { recurringEndDate?: string; deadAt?: string } = {}) => ({
  startDate: new Date(startDate),
  recurringEndDate: more.recurringEndDate ? new Date(more.recurringEndDate) : null,
  deadAt: more.deadAt ? new Date(more.deadAt) : null,
});

describe('eventPageState', () => {
  it('goes by the Eastern day, not UTC', () => {
    // 11 PM Eastern on the 20th is already the 21st in UTC
    expect(eventPageState(event('2026-12-21T04:00:00Z'), TODAY)).toBe('past');
    expect(eventPageState(event('2026-12-21T05:00:00Z'), TODAY)).toBe('upcoming');
  });

  it("keeps today's events upcoming all day", () => {
    expect(eventPageState(event('2026-12-21T14:00:00Z'), TODAY)).toBe('upcoming');
  });

  it('is upcoming until a run ends', () => {
    const run = { recurringEndDate: '2026-12-27T17:00:00Z' };
    expect(eventPageState(event('2026-12-01T17:00:00Z', run), TODAY)).toBe('upcoming');
    expect(eventPageState(event('2026-12-01T17:00:00Z', run), '2026-12-28')).toBe('past');
  });

  it('ignores an end date from before the start', () => {
    const stale = { recurringEndDate: '2026-11-01T17:00:00Z' };
    expect(eventPageState(event('2026-12-30T17:00:00Z', stale), TODAY)).toBe('upcoming');
  });

  it('is inactive once the source has dropped it, whatever its date', () => {
    const dead = { deadAt: '2026-12-10T00:00:00Z' };
    expect(eventPageState(event('2026-12-30T17:00:00Z', dead), TODAY)).toBe('inactive');
    expect(eventPageState(event('2026-12-01T17:00:00Z', dead), TODAY)).toBe('inactive');
  });
});

describe('eventPageNotice', () => {
  it('says nothing for an event still ahead', () => {
    expect(eventPageNotice(event('2026-12-30T17:00:00Z'), 'upcoming')).toBeNull();
  });

  it('names the listed Eastern date, or the last day of a run', () => {
    expect(eventPageNotice(event('2026-12-13T01:00:00Z'), 'past')).toBe(
      'This event was listed for Saturday, December 12, 2026. That date has passed.'
    );
    const run = event('2026-12-01T17:00:00Z', { recurringEndDate: '2026-12-13T17:00:00Z' });
    expect(eventPageNotice(run, 'past')).toContain('listed through Sunday, December 13, 2026.');
  });
});
