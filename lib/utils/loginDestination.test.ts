import { expect, it } from 'vitest';
import { loginDestination } from './loginDestination';
it.each([
  null,
  '',
  'https://other.invalid',
  '//other.invalid',
  '/\\other.invalid',
  '/\t/other.invalid',
  '/a/..//other.invalid',
])('uses the feed fallback for %j', (value) => {
  expect(loginDestination(value)).toBe('/events');
});
it('preserves the query and fragment of an internal deep link', () => {
  const next = '/events?search=blue%20ridge#today';
  expect(loginDestination(next)).toBe(next);
});
