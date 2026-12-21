import { describe, expect, it } from 'vitest';
import {
  parseElfsight,
  parseGoDaddy,
  parseMunchys,
  parseSpotHopper,
  parseSquarespace,
  parseTruckCalendar,
} from './truckFeeds';

const today = '2026-12-20';

describe('a Google calendar', () => {
  const event = (lines: string[]) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n');
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    event([
      'UID:weekly',
      'DTSTART;TZID=America/New_York:20261203T120000',
      'DTEND;TZID=America/New_York:20261203T200000',
      'RRULE:FREQ=WEEKLY;BYDAY=TH',
      'EXDATE;TZID=America/New_York:20261224T120000',
      'SUMMARY:Highland Brewing',
    ]),
    event([
      'UID:weekly',
      'RECURRENCE-ID;TZID=America/New_York:20261231T120000',
      'DTSTART;TZID=America/New_York:20261230T140000',
      'DTEND;TZID=America/New_York:20261230T180000',
      'SUMMARY:Highland Brewing',
    ]),
    event([
      'UID:errand',
      'DTSTART:20261222T130000Z',
      'DTEND:20261222T140000Z',
      'SUMMARY:Oil change',
    ]),
    event(['UID:private', 'DTSTART:20261222T170000Z', 'SUMMARY:Private Event']),
    'END:VCALENDAR',
  ].join('\r\n');

  it('applies skipped and moved dates and leaves out errands and private bookings', async () => {
    const stops = await parseTruckCalendar(
      ics,
      'Defiance',
      { today, until: '2027-01-08' },
      () => false
    );
    expect(stops.map(({ date, start, end }) => [date, start, end])).toEqual([
      ['2026-12-30', '14:00', '18:00'],
      ['2027-01-07', '12:00', '20:00'],
    ]);
  });
});

describe('Elfsight', () => {
  const at = (date: string, time: string) => ({ date, time });
  const widget = (events: unknown[]) =>
    JSON.stringify({ data: { widgets: { w1: { data: { settings: { events } } } } } });

  it('takes the place and address out of the title', () => {
    const events = [
      {
        name: 'TURGUA BREWING 3131 CANE CREEK RD FAIRVIEW, NC',
        start: at('2026-12-21', '16:30'),
        end: at('2026-12-21', '19:30'),
      },
      { name: 'DAY OFF', start: at('2026-12-22', '12:17'), end: at('2026-12-22', '12:17') },
    ];
    expect(parseElfsight(widget(events), 'w1', 'Delish')).toEqual([
      {
        truckName: 'Delish',
        date: '2026-12-21',
        start: '16:30',
        end: '19:30',
        placeName: 'Turgua Brewing',
        address: '3131 CANE CREEK RD FAIRVIEW, NC',
      },
    ]);
    expect(() => parseElfsight('{"data":{}}', 'w1', 'Delish')).toThrow(/changed/);
  });
});

describe('SpotHopper', () => {
  const day = (date: string, events = '') =>
    `<div class="day-card" data-date="${date}"><div class="event-card-body">${events}</div></div>`;
  const event = (time: string, title: string) =>
    `<div class="ev-content"><span class="ev-time">${time}</span><span class="ev-title">${title}</span></div>`;
  const month = (last: string) =>
    Array.from({ length: 30 }, (_, i) => day(`2026-12-${String(i + 1).padStart(2, '0')}`)).join(
      ''
    ) + last;

  it('keeps the truck nights and drops the site’s holiday promos', () => {
    const last = day(
      '2026-12-31',
      event('11am-2pm', 'New Year&#39;s Eve') + event('4pm-8pm', 'Wagbar Pizza Nights')
    );
    expect(parseSpotHopper(month(last), "Smokee's")).toEqual([
      {
        truckName: "Smokee's",
        date: '2026-12-31',
        start: '16:00',
        end: '20:00',
        placeName: 'Wagbar',
      },
    ]);
    expect(parseSpotHopper(month(''), "Smokee's")).toEqual([]);
    expect(() => parseSpotHopper('<html></html>', "Smokee's")).toThrow(/no calendar/);
  });
});

it('GoDaddy: Eastern times, address passed on', () => {
  const json = JSON.stringify({
    events: [
      {
        title: 'East AVL Farmers Market',
        location: '954 Tunnel Rd, Asheville, NC 28805, USA',
        start: '2026-11-06T15:00:00-05:00',
        end: '2026-11-06T18:00:00-05:00',
        allDay: false,
      },
    ],
  });
  expect(parseGoDaddy(json, 'Bluebird')).toEqual([
    {
      truckName: 'Bluebird',
      date: '2026-11-06',
      start: '15:00',
      end: '18:00',
      placeName: 'East AVL Farmers Market',
      address: '954 Tunnel Rd, Asheville, NC 28805',
    },
  ]);
  expect(parseGoDaddy('{"events":[]}', 'Bluebird')).toEqual([]);
  expect(() => parseGoDaddy('{}', 'Bluebird')).toThrow(/changed/);
});

it('Squarespace: no default map pin when the event has no address', () => {
  const json = JSON.stringify({
    upcoming: [
      {
        title: 'Currywurst! @ Old Haywood Filling Station',
        startDate: Date.parse('2026-12-27T21:00:00Z'),
        endDate: Date.parse('2026-12-28T01:00:00Z'),
        fullUrl: '/calendar/currywurst',
        location: { markerLat: 40.72, markerLng: -74 },
      },
    ],
  });
  expect(parseSquarespace(json, 'https://www.curry273.com/calendar', 'Curry273')).toEqual([
    {
      truckName: 'Curry273',
      date: '2026-12-27',
      start: '16:00',
      end: '20:00',
      placeName: 'Old Haywood Filling Station',
      url: 'https://www.curry273.com/calendar/currywurst',
    },
  ]);
});

it("Munchy's: dates without a year, closed days dropped", () => {
  const item = (date: string, name: string, ...lines: string[]) =>
    `<article class="event"><div class="date">${date}</div><div><strong>${name}</strong>${lines.map((l) => `<p>${l}</p>`).join('')}</div></article>`;
  const html =
    item('Thu, Dec 24', 'closed', 'All day') +
    item('Fri, Jan 1', 'Shell', '3:00 PM – 9:00 PM', '605 Swannanoa River Rd, Asheville, NC, USA') +
    '<p>Only the next 14 days are shown.</p>';
  expect(parseMunchys(html, "Munchy's", today)).toEqual([
    {
      truckName: "Munchy's",
      date: '2027-01-01',
      start: '15:00',
      end: '21:00',
      placeName: 'Shell',
      address: '605 Swannanoa River Rd, Asheville, NC',
    },
  ]);
  expect(() => parseMunchys('<html></html>', "Munchy's", today)).toThrow(/changed/);
});
