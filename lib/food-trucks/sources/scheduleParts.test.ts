import { describe, expect, it } from 'vitest';
import {
  clock,
  dateWithoutYear,
  easternTimes,
  isPublicStop,
  isRealDate,
  isWeekday,
  placeFromTitle,
  splitNameAndAddress,
} from './scheduleParts';

describe('dates', () => {
  it('knows which days exist and what weekday they are', () => {
    expect(isRealDate('2026-02-30')).toBe(false);
    expect(isRealDate('2026-12-24')).toBe(true);
    expect(isWeekday('2026-12-24', 'THURSDAY')).toBe(true);
    expect(isWeekday('2026-12-24', 'Fri')).toBe(false);
  });

  it('finds the year of a date printed without one, across New Year', () => {
    expect(dateWithoutYear('Mon', 'December', 21, '2026-12-20')).toBe('2026-12-21');
    expect(dateWithoutYear('Fri', 'Jan', 1, '2026-12-20')).toBe('2027-01-01');
    expect(dateWithoutYear('Thu', 'Dec', 31, '2027-01-02')).toBe('2026-12-31');
    expect(() => dateWithoutYear('Mon', 'Dec', 22, '2026-12-20')).toThrow(/not a date/);
  });
});

describe('times', () => {
  it('reads 12-hour clocks', () => {
    expect(clock('3:30 PM')).toBe('15:30');
    expect(clock('4pm')).toBe('16:00');
    expect(clock('12:00 AM')).toBe('00:00');
    expect(clock('noon')).toBeNull();
  });

  it('gives Eastern dates and times, winter and summer', () => {
    const at = (iso: string) => new Date(iso);
    expect(easternTimes(at('2026-12-27T01:00:00Z'), at('2026-12-27T03:00:00Z'))).toEqual({
      date: '2026-12-26',
      start: '20:00',
      end: '22:00',
    });
    expect(easternTimes(at('2026-07-04T16:00:00Z'), at('2026-07-04T16:00:00Z'))).toEqual({
      date: '2026-07-04',
      start: '12:00',
      end: null,
    });
  });
});

describe('isPublicStop', () => {
  it.each([
    'Private Event',
    'DAY OFF',
    'OFF - Reserves',
    'closed',
    'Blocked',
    'Maint',
    'Bloodwork',
    'Mission - Night Shift',
    'Erwin Middle',
    'Black Mountain Primary',
    'Carolina Day School',
    'VA Hospital',
    'Smith wedding',
    '',
  ])('leaves out %j', (title) => expect(isPublicStop(title)).toBe(false));

  it.each(['Highland Brewing', 'Middle Fork Farm', 'Birch Hill Apartments'])('keeps %j', (title) =>
    expect(isPublicStop(title)).toBe(true)
  );
});

describe('places', () => {
  it('splits a run-on name and address', () => {
    expect(
      splitNameAndAddress('Whistle Hop Brewing - 1288 Charlotte Hwy Fairview, NC 28730')
    ).toEqual({
      placeName: 'Whistle Hop Brewing',
      address: '1288 Charlotte Hwy Fairview, NC 28730',
    });
    expect(
      splitNameAndAddress('BIRCH HILL FROM 4:30 TO 8 PM ,115 Featherdown Way, Asheville, NC 28806')
    ).toEqual({ placeName: 'BIRCH HILL', address: '115 Featherdown Way, Asheville, NC 28806' });
    expect(splitNameAndAddress('3 Whisperwood Wy, Candler, NC 28715').placeName).toBe(
      '3 Whisperwood Wy, Candler, NC 28715'
    );
    expect(splitNameAndAddress('5 Points Flea Market')).toEqual({
      placeName: '5 Points Flea Market',
    });
  });

  it('finds the place in a calendar title', () => {
    const known = (name: string) => ['Orange Peel', 'Asheville Yards'].includes(name);
    const place = (title: string, location?: string) => placeFromTitle(title, location, known);
    expect(place('Orange Peel - Josh Ritter')?.placeName).toBe('Orange Peel');
    expect(place('Gary Clark Jr - Asheville Yards')?.placeName).toBe('Asheville Yards');
    expect(place('Ernest @ The Mule')?.placeName).toBe('The Mule');
    expect(place('Farmers Market @ 216 Whitson Ave')).toEqual({
      placeName: 'Farmers Market',
      address: '216 Whitson Ave',
    });
    expect(
      place(
        'The Vilas @ Avery Creek',
        'The Villas at Avery Creek, 260 Amethyst Cir, Arden, NC, USA'
      )
    ).toEqual({ placeName: 'The Villas at Avery Creek', address: '260 Amethyst Cir, Arden, NC' });
    expect(place('Orange Peel', 'The Orange Peel, 101 Biltmore Ave, Asheville, NC')).toEqual({
      placeName: 'Orange Peel',
      address: '101 Biltmore Ave, Asheville, NC',
    });
    expect(place('Hi Wire-RAD', '284 Lyman St, Asheville, NC 28801')).toEqual({
      placeName: 'Hi Wire-RAD',
      address: '284 Lyman St, Asheville, NC 28801',
    });
    expect(place('Highland Brewing')?.placeName).toBe('Highland Brewing');
    expect(place('Pick up Mom')).toBeNull();
  });
});
