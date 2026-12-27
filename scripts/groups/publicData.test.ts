import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { publicGroupValue } from './publicData';
it('removes private fields even in nested research packets', () => {
  const row = {
    name: 'Chess Club',
    notes: 'a@example.org',
    links: ['https://example.org/a%40example.org', 'https://zoom.us/j/000', 'tel:+18285550100'],
    phone: '(828) 555-0100',
  };
  expect(JSON.parse(JSON.stringify(row, publicGroupValue))).toEqual({
    name: 'Chess Club',
    notes: '',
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
