/**
 * The trucks that publish their own dated schedule. Add one with a line here; `truckKey` is its
 * key in data/food-trucks/trucks.json. StreetFoodFinder is left out on purpose: its terms ban
 * scraping and it answers with a captcha.
 */

import type { StopSource } from '../types';
import { fetchElfsight, googleCalendar } from './calendarFeeds';
import { fetchText } from './fetch';
import type { ReadRange } from './parse';
import { readSchedule } from './scheduleReader';
import {
  readElfsightEvents,
  readGoDaddy,
  readMunchys,
  readSquarespace,
  readTruckCalendar,
  readTruckNights,
  type TruckStop,
} from './truckFeeds';
import {
  canvaText,
  fetchImage,
  imagesBetween,
  newestCalendarUploads,
  pageText,
  recentSquareUploads,
  wixSchedule,
} from './truckPages';

type Read = (range: ReadRange, pageUrl: string, truckName: string) => Promise<TruckStop[]>;

function truck(truckKey: string, name: string, pageUrl: string, read: Read): StopSource {
  return {
    key: `truck:${truckKey}`,
    name,
    pageUrl,
    truckKey,
    trusted: true,
    read: async (range) =>
      (await read(range, pageUrl, name)).map((stop) => ({ truckName: name, ...stop })),
  };
}

const fromGoogle =
  (id: string): Read =>
  async (range) =>
    readTruckCalendar(await googleCalendar(id, range));

/** Code reads one page or file: the truck's own page unless `url` says otherwise */
const fromPage =
  (parse: (body: string, today: string, pageUrl: string) => TruckStop[], url?: string): Read =>
  async ({ today, signal }, pageUrl) =>
    parse(await fetchText(url ?? pageUrl, signal), today, pageUrl);

/** OpenRouter reads the page's text */
const fromText =
  (extract: (html: string) => string): Read =>
  async (range, pageUrl, truckName) => {
    const text = extract(await fetchText(pageUrl, range.signal));
    return readSchedule({ truckName, text }, range);
  };

/** OpenRouter reads the page's pictures */
const fromImages =
  (find: (html: string, pageUrl: string, today: string) => string[]): Read =>
  async (range, pageUrl, truckName) => {
    const urls = find(await fetchText(pageUrl, range.signal), pageUrl, range.today);
    if (urls.length === 0) return [];
    const images = await Promise.all(urls.map((url) => fetchImage(url, range.signal)));
    return readSchedule({ truckName, images }, range);
  };

export const TRUCK_SOURCES: StopSource[] = [
  // Calendars
  truck(
    'defiance-cafe',
    'Defiance Cafe',
    'https://www.defiance.cafe/',
    fromGoogle(
      'c_346ff56786d80c27b6aa6b442984a251cfa62a776841be26ac7f7853ba3b391f@group.calendar.google.com'
    )
  ),
  truck(
    'mehfil',
    'Mehfil',
    'https://mehfilasheville.com/asheville-downtown-mehfil-food-truck',
    fromGoogle(
      'dba4273d0a63a29cf278655e06eff260f14f03e4ecd6aaea5d940728ada7fbe5@group.calendar.google.com'
    )
  ),
  truck('delish-venezuelan', 'Delish', 'https://delishnc.com/', async ({ signal }, page) =>
    readElfsightEvents(await fetchElfsight('5d683701-3d7d-4582-a87b-da945cd17492', page, signal))
  ),
  truck(
    'smokees-pizza',
    "Smokee's Wood Fired Pizza",
    'https://smokeesavl.com/events',
    fromPage(readTruckNights)
  ),
  truck(
    'bluebird-bubble-tea',
    'Bluebird Bubble Tea',
    'https://bluebirdbubbletea.com/',
    fromPage(
      readGoDaddy,
      'https://calendar.apps.secureserver.net/v1/events/34a75343-c2eb-48ea-946b-f13e2b4e6878/f63d5c95-e7cc-45bf-a559-6305a5ccc035/32a7a6f4-308e-46c6-a0f2-810a019f5d20'
    )
  ),
  truck(
    'curry273',
    'Curry273',
    'https://www.curry273.com/calendar',
    fromPage(
      (json, _today, pageUrl) => readSquarespace(json, pageUrl),
      'https://www.curry273.com/calendar?format=json'
    )
  ),
  truck(
    'munchys',
    "Munchy's",
    'https://munchys.biz/',
    fromPage(readMunchys, 'https://munchys.biz/schedule.php')
  ),

  // Schedules written or drawn for people
  truck(
    'taste-of-tampa',
    'Taste of Tampa',
    'https://tasteoftampafoodtruck.com/schedule-%26-locations',
    fromText(pageText)
  ),
  truck(
    'the-blue-cardinal',
    'The Blue Cardinal',
    'https://www.bluecardinalcatering.com/',
    fromText(pageText)
  ),
  truck('the-outpost', 'The Outpost', 'https://outpostfoodtruck.com/', fromText(pageText)),
  truck('mean-mandys', "Mean Mandy's", 'https://meanmandysfoodtruck.com/', fromText(canvaText)),
  truck(
    'paperhouse-pizza',
    'Paperhouse Pizza',
    'https://www.paperhousepizza.com/',
    fromImages(recentSquareUploads)
  ),
  truck(
    'grushs-cajun-dino-grill',
    "Grush's Cajun Dino Grill",
    'https://grushscajundinogrill.com/',
    fromImages(newestCalendarUploads)
  ),
  truck(
    'master-bbq',
    'Master BBQ',
    'https://masterbbqusa.com/food-truck-menu/',
    fromImages((html, page) =>
      imagesBetween(html, 'Food Truck Locations', 'Place a Pick Up Order', page)
    )
  ),
  truck(
    'gogos-cinnamon-rolls',
    "GoGo's Cinnamon Rolls",
    'https://www.gogosoven.com/',
    fromImages(wixSchedule)
  ),
];
