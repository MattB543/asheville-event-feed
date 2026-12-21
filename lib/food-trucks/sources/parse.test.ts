import { describe, expect, it } from 'vitest';
import { FOOD_TRUCKS } from '../directory';
import {
  cleanTruckName,
  easternTimes,
  isPublicStop,
  isRealDate,
  nearestDate,
  publicPlace,
  splitNameAndAddress,
  timeRange,
} from './parse';

describe('dates', () => {
  it('picks the year that is closest, across New Year', () => {
    expect(nearestDate(1, 3, '2026-12-20')).toBe('2027-01-03');
    expect(nearestDate(12, 30, '2027-01-02')).toBe('2026-12-30');
  });

  it('rejects days that do not exist or are not the weekday beside them', () => {
    expect(nearestDate(12, 26, '2026-12-20', 'Saturday')).toBe('2026-12-26');
    expect(nearestDate(12, 26, '2026-12-20', 'SAT.')).toBe('2026-12-26');
    expect(nearestDate(12, 26, '2026-12-20', 'Friday')).toBeNull();
    expect(nearestDate(2, 30, '2026-12-20')).toBeNull();
    expect(isRealDate('2026-02-30')).toBe(false);
    expect(isRealDate('2026-13-01')).toBe(false);
    expect(isRealDate('2026-12-24')).toBe(true);
  });
});

describe('times', () => {
  it.each([
    ['4:00PM-8:00PM', '16:00', '20:00'],
    ['3:00 PM – 9:00 PM', '15:00', '21:00'],
    ['Paperhouse Pizza, 4:30–8:30 PM', '16:30', '20:30'],
    ['4-8pm', '16:00', '20:00'],
    ['11-2pm', '11:00', '14:00'],
    ['*9am-12pm*', '09:00', '12:00'],
    ['from 11:00am to 2:00 p.m.', '11:00', '14:00'],
    ['5pm-12am', '17:00', '00:00'],
    ['4 PM', '16:00', null],
    ['Big Brain Trivia, 7 PM', null, null],
    ['All day', null, null],
    // Dates and years beside a time are not hours
    ['Dec 26 - 5pm', null, null],
    ['12/26 - 5pm', null, null],
    ['2026-5pm', null, null],
    ['Dec 26 - 5pm-8pm', '17:00', '20:00'],
    ['5:75-8pm', null, null],
  ])('%s', (text, start, end) => {
    expect(timeRange(text)).toEqual({ start, end });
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
    'Food Truck: T.B.D. check back',
    'Food Truck: None scheduled',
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

  it('takes no truck in the directory for a private entry', () => {
    const names = FOOD_TRUCKS.flatMap((truck) => [truck.name, ...truck.aliases]);
    expect(names.filter((name) => cleanTruckName(name) === null)).toEqual([]);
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
    'Sarah & Tom Catering',
    'Transylvania County Offices',
    'Corporate lunch',
    'Baby shower',
    '',
  ])('leaves out %j', (title) => expect(isPublicStop(title)).toBe(false));

  it.each([
    'Highland Brewing',
    'Middle Fork Farm',
    'Birch Hill Apartments',
    'The Reserve @ Biltmore Park',
  ])('keeps %j', (title) => expect(isPublicStop(title)).toBe(true));
});

describe('publicPlace', () => {
  it('finds a place we know in the title or the location', () => {
    expect(publicPlace('Orange Peel - Josh Ritter')?.placeName).toBe('Orange Peel');
    expect(publicPlace('Ernest @ The Mule')?.placeName).toBe('The Mule');
    expect(publicPlace('Orange Peel', 'The Orange Peel, 101 Biltmore Ave, Asheville, NC')).toEqual({
      placeName: 'Orange Peel',
      address: '101 Biltmore Ave, Asheville, NC',
    });
    expect(publicPlace('Hi Wire-RAD Location', '284 Lyman St, Asheville, NC 28801, USA')).toEqual({
      placeName: 'Hi Wire-RAD Location',
      address: '284 Lyman St, Asheville, NC 28801',
    });
    expect(publicPlace('Josh Ritter', 'Sly Grog Lounge, 271 Haywood St, Asheville')).toEqual({
      placeName: 'Sly Grog Lounge',
      address: '271 Haywood St, Asheville',
    });
    expect(publicPlace('Dinner', '185 King Street')?.placeName).toBe('185 King Street');
    // A map link is no address
    expect(publicPlace('New Belgium', 'https://maps.app.goo.gl/x')?.address).toBeUndefined();
  });

  it('takes a place we do not know when its words say the public goes there', () => {
    expect(publicPlace('Farmers Market @ 216 Whitson Ave')).toEqual({
      placeName: 'Farmers Market',
      address: '216 Whitson Ave',
    });
    expect(
      publicPlace('Riverstone Apts', 'Riverstone Apartments, 231 Greenville Ave, Arden, NC, USA')
    ).toEqual({ placeName: 'Riverstone Apartments', address: '231 Greenville Ave, Arden, NC' });
    expect(publicPlace('Guidon Brewing Co')?.placeName).toBe('Guidon Brewing Co');
    expect(publicPlace('Lunch', 'Fox Brewing Co, 1 Main St, Sylva, NC')).toEqual({
      placeName: 'Fox Brewing Co',
      address: '1 Main St, Sylva, NC',
    });
    expect(publicPlace('Blind Elk Tap Room')?.placeName).toBe('Blind Elk Tap Room');
    expect(publicPlace('5 Points Flea Market')?.placeName).toBe('5 Points Flea Market');
  });

  it.each([
    ['Oil change', 'Valvoline Instant Oil Change, 1234 Patton Ave, Asheville, NC'],
    ['New tires', 'Tire Center, 1234 Patton Ave, Asheville, NC'],
    ['Sarah & Tom', '42 Dogwood Ln, Asheville, NC 28804'],
    ['Lunch', 'Mission Hospital, 509 Biltmore Ave, Asheville, NC'],
    ['Soccer Program at the Park', 'Clyde A. Erwin High School, 60 Lees Creek Rd, Asheville'],
    ['Dinner @ 12 Oak St'],
    ['42 Park Ave, Asheville'],
    ['Linamar', '490 Ferncliff Park Dr, Fletcher, NC'],
    ['Highland Brewing', '', 'Private party in the event barn'],
    ['Highland Brewing', '', 'Staff only'],
    ['Highland Brewing', '', 'Not open to the public'],
    ['Sarah & Tom @ 42 Market St, Asheville'],
    ['Sarah & Tom, 42 Market St'],
    ['Sarah & Tom', 'Park Ave, Asheville, NC'],
    ['Sarah & Tom on Market St'],
  ])('leaves out %j at %j', (title, location?: string, notes?: string) => {
    expect(publicPlace(title, location, notes)).toBeNull();
  });
});

it('splits a run-on name and address', () => {
  expect(
    splitNameAndAddress('Whistle Hop Brewing - 1288 Charlotte Hwy Fairview, NC 28730')
  ).toEqual({ name: 'Whistle Hop Brewing', address: '1288 Charlotte Hwy Fairview, NC 28730' });
  expect(
    splitNameAndAddress('BIRCH HILL FROM 4:30 TO 8 PM ,115 Featherdown Way, Asheville, NC 28806')
  ).toEqual({ name: 'BIRCH HILL', address: '115 Featherdown Way, Asheville, NC 28806' });
  expect(splitNameAndAddress('The Brew Pump (760 Haywood Rd, Asheville, NC 28806)')).toEqual({
    name: 'The Brew Pump',
    address: '760 Haywood Rd, Asheville, NC 28806',
  });
  expect(splitNameAndAddress('Riverstone at Long Shoals (14 Wooster St. Arden 28704)').name).toBe(
    'Riverstone at Long Shoals'
  );
  expect(splitNameAndAddress('3 Whisperwood Wy, Candler, NC 28715').name).toBe(
    '3 Whisperwood Wy, Candler, NC 28715'
  );
  expect(splitNameAndAddress('5 Points Flea Market')).toEqual({ name: '5 Points Flea Market' });
});
