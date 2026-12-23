import { describe, expect, it } from 'vitest';
import { splitStarted } from './pageEvents';

describe('splitStarted', () => {
  const morning = { id: 'morning', startsAt: '2026-12-22T14:00:00.000Z' };
  const noTime = { id: 'no time', startsAt: null };
  const evening = { id: 'evening', startsAt: '2026-12-23T00:00:00.000Z' };
  const rows = [noTime, morning, evening];

  it('sets aside events that began over an hour ago, keeping the order', () => {
    expect(splitStarted(rows, Date.parse('2026-12-22T17:00:00Z'))).toEqual({
      upcoming: [noTime, evening],
      started: [morning],
    });
  });

  it('keeps an event that began within the hour', () => {
    expect(splitStarted(rows, Date.parse('2026-12-22T14:59:00Z')).started).toEqual([]);
  });
});
