import { describe, expect, it } from 'vitest';
import { nextImageSrc } from './eventImages';

describe('nextImageSrc', () => {
  it.each([
    ['https://example.com/a.jpg?w=1', 'https://example.com/a.jpg?w=1'],
    ['//example.com/a.jpg', 'https://example.com/a.jpg'],
    ['/posters/a.jpg', '/posters/a.jpg'],
    // next/image throws on these
    ['/posters/a.jpg?v=2', null],
    ['posters/a.jpg', null],
    ['https://', null],
    ['/asheville-default.jpg', null],
    [null, null],
  ])('%s -> %s', (imageUrl, src) => {
    expect(nextImageSrc(imageUrl)).toBe(src);
  });
});
