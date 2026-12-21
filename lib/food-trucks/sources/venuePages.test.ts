import { expect, it } from 'vitest';
import type { RawStop } from '../types';
import {
  readBurningBlush,
  readDiatribe,
  readHaywoodCollege,
  readLookout,
  readNewBelgium,
  readSideways,
  readSouthernAppalachian,
  readTurguaPosts,
  findTurguaPosts,
} from './venuePages';
import { publicStops } from './venues';

const TODAY = '2026-12-20';

/** What a venue ends up listing, as short strings. */
const listed = (stops: RawStop[]) =>
  publicStops(stops).map(
    ({ date, start, end, truckName }) => `${date}${start ? ` ${start}-${end}` : ''} ${truckName}`
  );

it('publicStops: cleans the names, and keeps both shifts of a day', () => {
  const stop = (truckName: string, start: string | null = null, date = TODAY) => ({
    truckName,
    date,
    start,
    end: null,
  });
  const stops = publicStops([stop('A FOOD TRUCK', '11:00'), stop('A', '17:00'), stop('Closed')]);
  expect(stops).toEqual([stop('A', '11:00'), stop('A', '17:00')]);
  expect(() => publicStops([stop('A', null, '')])).toThrow('Unreadable date');
});

it('New Belgium: reads the truck carousel and not the ones around it', () => {
  const slide = (date: string, name: string) => `<li class="glide__slide">
    <p class="date t4 uppercase"><accessibility-caption> ${date} </accessibility-caption></p>
    <p class="s header-title"><accessibility-caption> ${name} </accessibility-caption></p></li>`;
  const html = `<div class="carousel__inner"><h2>Events</h2>${slide('Sunday, January 10, 2027', 'Yoga')}</div>
    <div class="carousel__inner"><h2>UPCOMING FOOD TRUCKS</h2><ul class="glide__slides">
    ${slide('Sunday, December 20, 2026', 'Dirty Gertie&#x27;s Taco Stand')}</ul></div>
    <div class="image-carousel__inner"><li class="glide__slide"><img></li></div>`;
  expect(listed(readNewBelgium(html))).toEqual(["2026-12-20 Dirty Gertie's Taco Stand"]);
  expect(() => readNewBelgium('<h2>Events</h2>')).toThrow('not on the page');
  expect(() => readNewBelgium(html.replaceAll('glide__slide', 'slide'))).toThrow('No slides');
  expect(readNewBelgium('<h2>UPCOMING FOOD TRUCKS</h2><p>None right now</p>')).toEqual([]);
});

it('Southern Appalachian: reads the month asked for, and refuses another', () => {
  const html = `<option value='12' selected="selected">December</option>
    <option value='2026' selected="selected">2026</option>
    <div id='event_15060-31' class="tec-event"><a href="https://x.com/a">El Querubin Food Truck</a></div>
    <div id='event_15061-31' class="tec-event"><a href="https://x.com/b">New Year&#8217;s Party</a></div>`;
  expect(readSouthernAppalachian(html, '2026-12')).toEqual([
    {
      truckName: 'El Querubin Food Truck',
      date: '2026-12-31',
      start: null,
      end: null,
      url: 'https://x.com/a',
    },
  ]);
  expect(() => readSouthernAppalachian(html, '2027-01')).toThrow('Asked for 2027-01');
  const redesigned = html.replaceAll("id='event_", "id='item_");
  expect(() => readSouthernAppalachian(redesigned, '2026-12')).toThrow('No events');
});

it('Turgua: reads the dated lines of a weekly post', () => {
  const html = `<h1>TURGUA FOOD TRUCK SCHEDULE</h1><p>Saturday 12/19: <strong>DELISH</strong><br/>
    <a href="#">@delish</a></p><p>Sunday 12/20: <strong>FAITHFUL FLAMES BBQ</strong></p>`;
  const post = { url: 'https://x.com/post', html };
  const flyer = { url: 'https://x.com/flyer', html: '<p>Happy holidays!</p>' };
  expect(listed(readTurguaPosts([flyer, post], TODAY))).toEqual([
    '2026-12-19 DELISH',
    '2026-12-20 FAITHFUL FLAMES BBQ',
  ]);
  expect(() => readTurguaPosts([flyer], TODAY)).toThrow('No days');

  const list = (links: string) => `<!--fwp-loop-->${links}<div class="facetwp-pager">`;
  expect(findTurguaPosts(list('<a href="/a" class="event event_type-food-trucks">'))).toEqual([
    '/a',
  ]);
  expect(findTurguaPosts(list(''))).toEqual([]);
  expect(findTurguaPosts(list('Nothing coming up. <a href="/past">archives</a>'))).toEqual([]);
  expect(() => findTurguaPosts(list('<a href="/a" class="event">'))).toThrow('No food truck posts');
});

it('Sideways: takes each day’s trucks from under its heading', () => {
  const insert = [
    "Sunday 12/20: \tChristmas Maker's Market 12-4 PM",
    '\t\t\t\tFood Truck: Delish',
    'Thursday 12/24: CLOSED',
    'Saturday 12/26: \tFood Trucks: El Bodegon & Taqueria Lupita',
    'Sunday 12/27: \tFood Truck: Mac & Cheese Hound',
    'Saturday 1/2: \tFood Trucks: Mac & Cheese Hound, Fire & Ice and Delish',
    'Friday 1/1: \tFood Truck: Indian',
    'Friday : CLOSED',
    '\tFood Truck: Nobody',
    // 1/9 is a Saturday
    'Sunday 1/9: \tFood Truck: Typo',
  ].join('\n');
  const state = JSON.stringify({ page: { boxes: [{ quill: { ops: [{ insert }] } }] } });
  const html = `<script>window.__BOOTSTRAP_STATE__ = ${state};\n</script>`;
  expect(listed(readSideways(html, TODAY))).toEqual([
    '2026-12-20 Delish',
    '2026-12-26 El Bodegon',
    '2026-12-26 Taqueria Lupita',
    '2026-12-27 Mac & Cheese Hound',
    '2027-01-02 Mac & Cheese Hound',
    '2027-01-02 Delish',
    '2027-01-02 Fire & Ice',
  ]);
  expect(() => readSideways('<html></html>', TODAY)).toThrow('embedded state');
  const redesigned = html.replace(/(Food Trucks?):/g, '$1 -');
  expect(() => readSideways(redesigned, TODAY)).toThrow('No food truck lines');
});

it('Lookout: finds the events that are trucks, on every day they repeat', () => {
  const card = (id: string, title: string, text: string) =>
    `<div aria-label="${title}" class="event-calendar-card "><h2>${title}</h2>
     <div data-event-id="${id}">${text}</div></div>`;
  const day = (date: string, id: string, time: string, title: string) =>
    `<div class="day-card has-events" data-date="${date}"><div class="calendar-day-event"
     data-event-id="${id}"><span class="ev-time">${time}</span><span class="ev-title">${title}</span>
     <span class="ev-date">${date}</span></div></div>`;
  const html = [
    card('1', 'Mehfil Indian Mondays', 'Mehfil Indian Food Truck will be back'),
    card('2', 'Trivia', 'Every Tuesday'),
    card('3', 'Lunch with Zap Street Thai!', 'Delicious Thai food'),
    day('2026-12-21', '1', '4pm-8pm', 'Mehfil Indian Mondays'),
    day('2026-12-22', '2', '6:30pm-8:30pm', 'Trivia'),
    day('2027-01-04', '1', '4pm-8pm', 'Mehfil Indian Mondays'),
    day('2027-01-09', '3', '12pm-3pm', 'Lunch with Zap Street Thai!'),
    '<div class="day-card "></div>'.repeat(28),
  ].join('');
  expect(listed(readLookout(html))).toEqual([
    '2026-12-21 16:00-20:00 Mehfil Indian',
    '2027-01-04 16:00-20:00 Mehfil Indian',
    '2027-01-09 12:00-15:00 Zap Street Thai',
  ]);
  expect(() => readLookout('<html></html>')).toThrow('not on the page');
});

it('Burning Blush: turns weekday names into that week’s dates', () => {
  const html = `<h3 class="modal-heading">Food Trucks</h3><div>Dec 28th - Jan 3rd</div>
    <div>Monday - Beefie Boys</div><div>Thursday - No Food Truck - Closing at 4pm</div>
    <div>Sunday - Bric's Dip &amp; Roll</div><div>NOTE: call first</div>
    <div class="modal-header"><div>Monday - Something else</div></div>`;
  expect(listed(readBurningBlush(html, TODAY))).toEqual([
    '2026-12-28 Beefie Boys',
    "2027-01-03 Bric's Dip & Roll",
  ]);
  // A holiday week that starts on a Saturday
  expect(
    listed(readBurningBlush(html.replace('Dec 28th - Jan 3rd', 'Jan 2nd - Jan 3rd'), TODAY))
  ).toEqual(["2027-01-03 Bric's Dip & Roll"]);
  expect(() => readBurningBlush('<h3 class="modal-heading">Food Trucks</h3>', TODAY)).toThrow();
});

it('Diatribe: tells trucks from trivia', () => {
  const row = (date: string, what: string) =>
    `<tr><td><b>${date.replace('Dec', '<span>Dec')}</span></b></td><td>${what}</td></tr>`;
  const html = `<h1 class="sw">Calendar</h1><table>
    ${row('Monday, Dec. 28', '<b> <a href="#">Paperhouse Pizza</a></b>, 4:30–8:30 PM</br> Big Brain Trivia, 7 PM')}
    ${row('Tuesday, Dec. 29', "Anniversary!</br> Mean Mandy's Foodtruck 2-8pm")}
    ${row('Thursday, Dec. 31', 'Regular hours <!-- <b><a>Old Truck</a></b> -->')}
    </table><table><tr><td>Menu</td></tr></table>`;
  expect(listed(readDiatribe(html, TODAY))).toEqual([
    '2026-12-28 16:30-20:30 Paperhouse Pizza',
    "2026-12-29 14:00-20:00 Mean Mandy's",
  ]);
  expect(() => readDiatribe('<h1>Menu</h1>', TODAY)).toThrow('not on the page');
});

it('Haywood Community College: uses its stated hours unless a row has its own', () => {
  const html = `<h3>Bobcat Bites Schedule</h3><p>Spring Semester 2027</p><table>
    <tr><td>February 11</td><td>Roam Coffee *9am-12pm*</td></tr>
    <tr><td>February 18</td><td>Hit the Pit</td></tr></table>
    <p>Trucks are here from 11:00am to 2:00pm unless otherwise stated.</p>`;
  expect(listed(readHaywoodCollege(html))).toEqual([
    '2027-02-11 09:00-12:00 Roam Coffee',
    '2027-02-18 11:00-14:00 Hit the Pit',
  ]);
});
