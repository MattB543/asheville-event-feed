import { expect, it } from 'vitest';
import { getZipFromCoords } from './geo';
it('separates downtown from West Asheville and leaves uncovered coordinates unknown', () => {
  expect(getZipFromCoords(35.595, -82.555)).toBe('28801');
  expect(getZipFromCoords(35.578, -82.592)).toBe('28806');
  expect(getZipFromCoords(35.54, -82.68)).toBeUndefined();
  expect(getZipFromCoords(NaN, NaN)).toBeUndefined();
});
