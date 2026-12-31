import { describe, expect, it } from 'vitest';
import { getVenueForEvent } from './venues';

describe('getVenueForEvent', () => {
  it('trusts a four-letter name only when it is the whole name', () => {
    expect(getVenueForEvent('VOWL', null)).toBe('vowl bar');
    expect(getVenueForEvent(null, 'The Hook, Asheville, NC')).toBe('hook at hopfly');
    expect(getVenueForEvent(null, 'Haunt by spoon + hook, Asheville, NC')).toBeNull();
    expect(getVenueForEvent(null, null, 'Dinner at Hook & Ladder')).toBeNull();
    // Longer names are found inside a title
    expect(getVenueForEvent(null, null, 'Comedy at The Hook at HopFly')).toBe('hook at hopfly');
  });
});
