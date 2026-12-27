import { expect, it } from 'vitest';
import { assertLocalDatabase } from './localDatabase';

it('accepts local PostgreSQL targets and requires a test database for scraper tests', () => {
  expect(() => assertLocalDatabase('postgresql://localhost/avlgo')).not.toThrow();
  expect(() => assertLocalDatabase('postgresql://localhost/avlgo', true)).toThrow();
  expect(() =>
    assertLocalDatabase('postgres://postgres@127.0.0.1:55476/avlgo_test', true)
  ).not.toThrow();
});
it.each([
  undefined,
  '',
  'invalid',
  'postgres://hosted.example/avlgo_test',
  'postgres://localhost/db?host=remote',
  'postgres://localhost/db?hostaddr=remote',
  'postgres://localhost/avlgo_test?database=other',
  'postgres://localhost/avlgo_test?path=/tmp',
])('refuses ambiguous or non-local database targets', (url) => {
  expect(() => assertLocalDatabase(url)).toThrow(/local PostgreSQL/);
});
