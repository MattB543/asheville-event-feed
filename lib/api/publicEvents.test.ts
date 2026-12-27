import { it, expect } from 'vitest';
import { parseExportFilters } from './publicEvents';
it('preserves commas and accepts legacy links for both JSON and Markdown exports', () => {
  const params = new URLSearchParams('blockedHosts=old,older&blockedKeywords=legacy');
  params.append('blockedHost', 'Club, Inc.');
  params.append('blockedHost', 'New host');
  params.append('blockedKeyword', 'Food, drink');
  expect(parseExportFilters(params)).toMatchObject({
    blockedHosts: ['Club, Inc.', 'New host', 'old', 'older'],
    blockedKeywords: ['Food, drink', 'legacy'],
  });
});
