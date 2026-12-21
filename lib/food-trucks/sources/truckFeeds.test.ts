import { expect, it } from 'vitest';
import {
  readElfsightEvents,
  readGoDaddy,
  readMunchys,
  readSquarespace,
  readTruckCalendar,
  readTruckNights,
} from './truckFeeds';

const today = '2026-12-20';

it('Google calendar: keeps the public stops, all-day ones too', () => {
  const entry = (title: string, location = '', start: string | null = '12:00') => ({
    title,
    location,
    description: '',
    date: '2026-12-26',
    start,
    end: null,
  });
  expect(
    readTruckCalendar([
      entry('Highland Brewing', '', null),
      entry('Private Event', 'Highland Brewing Company, 12 Old Charlotte Hwy, Asheville, NC'),
      entry('Smith family', '42 Dogwood Ln, Asheville, NC'),
    ])
  ).toEqual([
    {
      date: '2026-12-26',
      start: null,
      end: null,
      placeName: 'Highland Brewing',
      address: undefined,
    },
  ]);
});

it('Elfsight: takes the place and address out of the title', () => {
  const at = (date: string, time: string) => ({ date, time });
  const event = (name: string) => ({
    name,
    start: at('2026-12-21', '16:30'),
    end: at('2026-12-21', '19:30'),
  });
  const events = [
    event('TURGUA BREWING 3131 CANE CREEK RD FAIRVIEW, NC'),
    event('DAY OFF'),
    event(' 3 Whisperwood Wy, Candler, NC 28715'),
    event('LINAMAR 490 FERNCLIFF PARK DR, FLETCHER, NC'),
  ];
  expect(readElfsightEvents({ settings: { events } })).toEqual([
    {
      date: '2026-12-21',
      start: '16:30',
      end: '19:30',
      placeName: 'Turgua Brewing',
      address: '3131 CANE CREEK RD FAIRVIEW, NC',
    },
  ]);
  expect(() => readElfsightEvents({})).toThrow(/changed/);
});

it('SpotHopper: keeps the truck nights and drops the site’s holiday promos', () => {
  const day = (date: string, events = '') =>
    `<div class="day-card" data-date="${date}"><div class="event-card-body">${events}</div></div>`;
  const event = (time: string, title: string) =>
    `<div class="calendar-day-event" data-event-id="1"><span class="ev-time">${time}</span><span class="ev-title">${title}</span></div>`;
  const month = (last: string) =>
    Array.from({ length: 30 }, (_, i) => day(`2026-12-${String(i + 1).padStart(2, '0')}`)).join(
      ''
    ) + last;

  const last = day(
    '2026-12-31',
    event('11am-2pm', 'New Year&#39;s Eve') + event('4pm-8pm', 'Wagbar Pizza Nights')
  );
  expect(readTruckNights(month(last))).toEqual([
    {
      date: '2026-12-31',
      start: '16:00',
      end: '20:00',
      placeName: 'Wagbar',
    },
  ]);
  expect(readTruckNights(month(''))).toEqual([]);
  expect(() => readTruckNights(month(last).replaceAll('ev-title', 'name'))).toThrow(
    /could be read/
  );
  expect(() => readTruckNights('<html></html>')).toThrow(/not on the page/);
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
  expect(readGoDaddy(json)).toEqual([
    {
      date: '2026-11-06',
      start: '15:00',
      end: '18:00',
      placeName: 'East AVL Farmers Market',
      address: '954 Tunnel Rd, Asheville, NC 28805',
    },
  ]);
  expect(readGoDaddy('{"events":[]}')).toEqual([]);
  expect(() => readGoDaddy('{}')).toThrow(/changed/);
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
      {
        title: 'Smith Family',
        startDate: Date.parse('2026-12-28T21:00:00Z'),
        fullUrl: '/calendar/smith',
        location: { addressTitle: 'The Smiths', addressLine1: '42 Dogwood Ln' },
      },
    ],
  });
  expect(readSquarespace(json, 'https://www.curry273.com/calendar')).toEqual([
    {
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
    item('Sat, Dec 26', 'The Smiths', '3:00 PM – 9:00 PM', '42 Dogwood Ln, Asheville, NC') +
    item(
      'Fri, Jan 1',
      'Shell Gas Station',
      '3:00 PM &ndash; 9:00 PM',
      '605 Swannanoa River Rd, Asheville, NC, USA'
    ) +
    '<p>Only the next 14 days are shown.</p>';
  expect(readMunchys(html, today)).toEqual([
    {
      date: '2027-01-01',
      start: '15:00',
      end: '21:00',
      placeName: 'Shell Gas Station',
      address: '605 Swannanoa River Rd, Asheville, NC',
    },
  ]);
  expect(() => readMunchys('<html></html>', today)).toThrow(/changed/);
  const redesigned = html.replaceAll('class="event"', 'class="stop"');
  expect(() => readMunchys(redesigned, today)).toThrow(/could be read/);
});
