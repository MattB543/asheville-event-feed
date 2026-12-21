import { describe, expect, it } from 'vitest';
import { cleanTruckName, nearestDate, timeRange } from './venueText';

describe('cleanTruckName', () => {
  it.each([
    ["Food Truck:  Let's Cook", "Let's Cook"],
    ['Mehfil &#8211; Food Truck', 'Mehfil'],
    ['Munchy’s Food Truck', 'Munchy’s'],
    ['Smasheville Foodtruck', 'Smasheville'],
    ['HAPPY BELLY ', 'HAPPY BELLY'],
    ['Bric&#x27;s Dip &amp; Roll', "Bric's Dip & Roll"],
    ['Zap! Thai Street food', 'Zap! Thai Street food'],
  ])('%s', (title, name) => {
    expect(cleanTruckName(title)).toBe(name);
  });

  it.each([
    'Food Truck:',
    'Food Truck: TBD',
    'Food Truck: Indian',
    'Food Truck',
    'No Food Truck - Closing at 4pm',
    'Closed - Merry Christmas!',
    'Never Blue CANCELLED',
    'Hal party of 8',
    'COMMUNITY POTLUCK!!',
    'Bbsit',
    'Private event',
  ])('drops %s', (title) => {
    expect(cleanTruckName(title)).toBeNull();
  });
});

describe('nearestDate', () => {
  it('picks the year that is closest', () => {
    expect(nearestDate(1, 3, '2026-12-20')).toBe('2027-01-03');
    expect(nearestDate(12, 30, '2027-01-02')).toBe('2026-12-30');
  });

  it('rejects a date that is not the weekday beside it', () => {
    expect(nearestDate(12, 26, '2026-12-20', 'Saturday')).toBe('2026-12-26');
    expect(nearestDate(12, 26, '2026-12-20', 'Friday')).toBeNull();
    expect(nearestDate(2, 30, '2026-12-20')).toBeNull();
  });
});

describe('timeRange', () => {
  it.each([
    ['4:00PM-8:00PM', '16:00', '20:00'],
    ['Paperhouse Pizza, 4:30–8:30 PM', '16:30', '20:30'],
    ['11-2pm', '11:00', '14:00'],
    ['*9am-12pm*', '09:00', '12:00'],
    ['from 11:00am to 2:00pm', '11:00', '14:00'],
    ['5pm-12am', '17:00', '00:00'],
    ['Big Brain Trivia, 7 PM', null, null],
  ])('%s', (text, start, end) => {
    expect(timeRange(text)).toEqual({ start, end });
  });
});
