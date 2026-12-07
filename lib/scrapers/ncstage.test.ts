import { describe, expect, it } from 'vitest';
import { parsePerformancesPage } from './ncstage';

/** One row of ThunderTix's performances page, as served since December 2026. */
function row(id: string, datetime: string, weekday: string, time: string): string {
  return `
  <li class="event-wrapper performance-list-row " id="performance_${id}">
    <div class="performance-list-tile" aria-hidden="true">
      <span class="performance-list-tile-month">Feb</span>
      <span class="performance-list-tile-day">3</span>
      <span class="performance-list-tile-weekday">${weekday.slice(0, 3)}</span>
    </div>
    <div class="performance-list-details">
      <div class="performance-list-name">Jeeves at Sea - Choose Your Price Night!</div>
      <time class="performance-list-date" datetime="${datetime}">
        <span class="d-none d-sm-inline">${weekday}</span>
        <span class="d-sm-none">${weekday}</span>
      </time>
      <div class="performance-list-time">${time}</div>
    </div>
    <div class="performance-list-actions">
      <a class="btn btn-success" rel="nofollow" aria-label="Select tickets" href="/performances/${id}/section/66995?event_id=267688">Select</a>
    </div>
  </li>`;
}

const PAGE = `
<p class="performance-list-summary">3 performances · All times EST</p>
<div class="performance-list">
  <section class="performance-list-month">
    <h2 class="performance-list-month-heading">December 2026</h2>
    <ul class="performance-list-rows list-unstyled mb-0">
      ${row('3266001', '2026-12-11T14:00:00-06:00', 'Friday, December 11', '2:00 PM')}
    </ul>
  </section>
  <section class="performance-list-month">
    <h2 class="performance-list-month-heading">February 2027</h2>
    <ul class="performance-list-rows list-unstyled mb-0">
      ${row('3266057', '2027-02-03T19:30:00-06:00', 'Wednesday, February 3', '7:30 PM')}
    </ul>
  </section>
  <section class="performance-list-month">
    <h2 class="performance-list-month-heading">May 2027</h2>
    <ul class="performance-list-rows list-unstyled mb-0">
      ${row('3266099', '2027-05-05T19:30:00-05:00', 'Wednesday, May 5', '7:30 PM')}
    </ul>
  </section>
</div>`;

// `npm test` runs with TZ=UTC, as Vercel does
describe('NC Stage performances page', () => {
  it('reads every performance as Eastern clock time, ignoring the Central offset', () => {
    const performances = parsePerformancesPage(PAGE, '267688');
    expect(performances.map((p) => p.dateTime.toISOString())).toEqual([
      '2026-12-11T19:00:00.000Z', // 2:00 PM EST
      '2027-02-04T00:30:00.000Z', // 7:30 PM EST
      '2027-05-05T23:30:00.000Z', // 7:30 PM EDT
    ]);
  });

  it('numbers performances in page order', () => {
    expect(parsePerformancesPage(PAGE, '267688').map((p) => p.id)).toEqual([
      '267688-0',
      '267688-1',
      '267688-2',
    ]);
  });

  it('finds nothing on a page with no performance rows', () => {
    expect(parsePerformancesPage('<p>No upcoming performances</p>', '267688')).toEqual([]);
  });
});
