import { describe, expect, it } from 'vitest';
import { checkGroups, type EventForAIDedup } from './aiDeduplication';

const row = (id: string, fields: Partial<EventForAIDedup> = {}): EventForAIDedup => ({
  id,
  title: 'A Charlie Brown Christmas',
  description: null,
  organizer: 'Wortham Center',
  location: 'Wortham Center, 18 Biltmore Ave, Asheville, NC',
  startDate: new Date('2026-12-24T00:00:00Z'), // 7 PM
  price: null,
  source: 'VENUE_CALENDAR',
  ...fields,
});
const group = (keep: string, ...remove: string[]) => ({ keep, remove, reason: 'same' });

describe('checkGroups', () => {
  it('keeps a matinee the model called a copy of the evening performance', () => {
    const evening = row('evening');
    const matinee = row('matinee', { startDate: new Date('2026-12-23T20:00:00Z') });
    const copy = row('copy', { source: 'MOUNTAIN_X' });
    const rows = [evening, matinee, copy];
    expect(checkGroups([group('evening', 'matinee')], rows)).toEqual([]);
    expect(checkGroups([group('evening', 'matinee', 'copy')], rows)).toEqual([
      group('evening', 'copy'),
    ]);
  });

  it('keeps both performances when the model calls them copies of a third listing', () => {
    const rows = [
      row('noTime', { source: 'AVL_TODAY', timeUnknown: true }),
      row('evening'),
      row('matinee', { startDate: new Date('2026-12-23T20:00:00Z') }),
    ];
    const [checked] = checkGroups([group('noTime', 'matinee', 'evening')], rows);
    expect(checked.remove).toEqual(['evening']);
  });

  it('removes nothing for a keeper at another venue', () => {
    const elsewhere = row('elsewhere', {
      title: 'Stand-Up Comedy',
      organizer: 'The Orange Peel',
      location: 'The Orange Peel, 101 Biltmore Ave, Asheville, NC',
    });
    expect(checkGroups([group('elsewhere', 'a')], [elsewhere, row('a')])).toEqual([]);
  });

  it('removes a poster rather than the listing it copies', () => {
    const rows = [row('poster', { source: 'POSTER' }), row('listing'), row('other')];
    expect(checkGroups([group('poster', 'listing', 'other')], rows)).toEqual([
      group('listing', 'poster'),
    ]);
  });

  it('never removes both of a pair', () => {
    expect(checkGroups([group('a', 'b'), group('b', 'a')], [row('a'), row('b')])).toEqual([]);
  });
});
