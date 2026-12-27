import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { publicGroupValue } from './publicData';
it('removes private fields even in nested research packets', () => {
  const row = {
    name: 'Chess Club',
    notes: 'a@example.org',
    mobile: '+18285550100',
    encoded: 'Meet 100% online https%3A%2F%2Fzoom.us%2Fj%2F000',
    links: ['https://example.org/a%40example.org', 'https://zoom.us/j/000', 'tel:+18285550100'],
    phone: '(828) 555-0100',
  };
  expect(JSON.parse(JSON.stringify(row, publicGroupValue))).toEqual({
    name: 'Chess Club',
    notes: '',
    mobile: '',
    encoded: '',
    links: ['', '', ''],
    phone: '',
  });
});
it('keeps contact and meeting details out of public group data', () => {
  const dir = 'data/groups';
  const flagged: string[] = [];
  for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.json')) continue;
    const data: unknown = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    // Report file names only, never the content being removed.
    if (JSON.stringify(data) !== JSON.stringify(data, publicGroupValue)) flagged.push(file);
  }
  expect(flagged).toEqual([]);
});
