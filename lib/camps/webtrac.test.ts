import { describe, expect, it } from 'vitest';
import type { ActivityRow } from '@/lib/scrapers/ashevilleparksrec';
import { webTracCards } from './webtrac';

/** The card for one summer camp with these weeks: [status, first day]. */
function cardFor(readAt: string, weeks: Array<[string, string]>) {
  const rows = weeks.map(
    ([status, beginDate], index): ActivityRow => ({
      fmid: String(index + 1),
      title: `Shiloh Summer Camp Week ${index + 1}`,
      status,
      beginDate,
      endDate: beginDate,
      meetDays: [1],
      locationLabel: 'Shiloh',
      residentFee: 100,
      nonResidentFee: 100,
      ages: '6-11.99',
      category: 'Youth Camps',
    })
  );
  const cards = webTracCards({ readAt, activities: rows.length, rows, details: {} }, null);
  expect(cards).toHaveLength(1);
  return {
    camp: cards[0].availability?.status ?? null,
    weeks: cards[0].sessions.map((session) => session.status),
  };
}

describe('the city catalog\'s "Unavailable"', () => {
  it("is unknown for a week that hasn't begun: registration may not have opened", () => {
    expect(
      cardFor('2026-12-18T05:20:00Z', [
        ['Unavailable', '2027-06-14'],
        ['Unavailable', '2027-06-21'],
      ])
    ).toEqual({ camp: null, weeks: [null, null] });
  });

  it('is closed for a week that has', () => {
    expect(
      cardFor('2027-06-23T05:20:00Z', [
        ['Unavailable', '2027-06-14'],
        ['Unavailable', '2027-06-21'],
        ['Full', '2027-06-28'],
      ])
    ).toEqual({ camp: 'closed', weeks: ['closed', 'closed', 'full'] });
  });

  it("reads as open once some weeks are, before the later weeks' turn", () => {
    expect(
      cardFor('2027-04-18T05:20:00Z', [
        ['Available', '2027-06-14'],
        ['Unavailable', '2027-07-19'],
      ])
    ).toEqual({ camp: 'available', weeks: ['available', null] });
  });

  it('leaves the other statuses as they were', () => {
    expect(
      cardFor('2026-12-18T05:20:00Z', [
        ['Available', '2027-06-14'],
        ['Cancelled', '2027-06-21'],
      ])
    ).toEqual({ camp: 'mixed', weeks: ['available', 'closed'] });
  });
});
