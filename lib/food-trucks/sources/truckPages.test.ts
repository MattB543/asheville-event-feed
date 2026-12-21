import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  canvaText,
  imagesBetween,
  newestCalendarUploads,
  pageText,
  recentSquareUploads,
  shrinkImage,
  wixSchedule,
} from './truckPages';

const page = 'https://truck.example/';

describe('text pages', () => {
  it('keeps a line per block, without scripts', () => {
    const html =
      '<h2>Our Schedule</h2><script>var a</script><p>Friday 1/1 &amp; on<br>Highland</p>';
    expect(pageText(html)).toBe('Our Schedule\nFriday 1/1 & on\nHighland');
    expect(() => pageText('<p>Account suspended</p>')).toThrow(/schedule/);
  });

  it('reads the text a Canva page draws itself from', () => {
    const html = String.raw`{"A":["Upcoming Services\\n"],"B":["\\n","Thursday, November 12 @ Diatribe (4 - 8)\\n"]}`;
    expect(canvaText(html)).toBe('Upcoming Services\nThursday, November 12 @ Diatribe (4 - 8)');
  });
});

describe('finding the current picture', () => {
  it('WordPress: the newest calendars, full size', () => {
    const upload = (path: string) => `<img src="https://t.example/wp-content/uploads/${path}">`;
    const html = [
      '2026/09/September-calendar.png',
      '2026/11/November-calendar.png',
      '2026/12/December-Calendar-200x200.jpeg',
      '2026/12/December-Calendar.jpeg',
      '2026/12/January-Calendar.jpeg',
      '2026/12/Logo.png',
    ].map(upload);
    expect(newestCalendarUploads(html.join(' '), page, '2026-12-28')).toEqual([
      'https://t.example/wp-content/uploads/2026/12/December-Calendar.jpeg',
      'https://t.example/wp-content/uploads/2026/12/January-Calendar.jpeg',
      'https://t.example/wp-content/uploads/2026/11/November-calendar.png',
    ]);
    expect(newestCalendarUploads(html.join(' '), page, '2027-06-01')).toEqual([]);
    expect(() => newestCalendarUploads(upload('2026/12/Logo.png'), page, '2026-12-28')).toThrow(
      /No schedule/
    );
  });

  it('Square Online: only recent uploads, nothing when all are old', () => {
    const html = String.raw`"\/uploads\/b\/abc\/Calendar%20%285%29_1793644926.png" "\/uploads\/b\/abc\/logo_1714085330.png"`;
    expect(recentSquareUploads(html, page, '2026-12-20')).toEqual([
      'https://truck.example/uploads/b/abc/Calendar%20%285%29_1793644926.png',
    ]);
    expect(recentSquareUploads(html, page, '2027-06-01')).toEqual([]);
    expect(() => recentSquareUploads('<html></html>', page, '2026-12-20')).toThrow(/No schedule/);
  });

  it('Square Online: the four newest', () => {
    const html = [1, 2, 3, 4, 5].map((n) => `"/uploads/b/abc/${n}_179364492${n}.png"`).join(' ');
    const urls = recentSquareUploads(html, page, '2026-12-20');
    expect(urls.map((url) => /\/(\d)_/.exec(url)?.[1])).toEqual(['5', '4', '3', '2']);
  });

  it('between two headings, and by name on Wix', () => {
    const html =
      '<img src="https://a/1.png"><h2>Where</h2><img loading="lazy" src="https://a/2.png"><h2>Order</h2>';
    expect(imagesBetween(html, 'Where', 'Order', page)).toEqual(['https://a/2.png']);
    expect(() => imagesBetween(html, 'Locations', 'Order', page)).toThrow(/changed/);

    const wix =
      'https://static.wixstatic.com/media/ab_1~mv2.png/v1/fill/w_600/December%20Schedule.png';
    expect(wixSchedule(`<img src="${wix}">`, page)).toEqual([
      'https://static.wixstatic.com/media/ab_1~mv2.png/v1/fit/w_1200,h_1600,q_90/schedule.jpg',
    ]);
  });
});

it('shrinks a picture to a JPEG that fits, on white where it was see-through', async () => {
  const background = { r: 0, g: 0, b: 0, alpha: 0 };
  const png = await sharp({ create: { width: 3200, height: 800, channels: 4, background } })
    .png()
    .toBuffer();
  const jpeg = Buffer.from(await shrinkImage(new Uint8Array(png).buffer), 'base64');
  const { format, width, height } = await sharp(jpeg).metadata();
  expect({ format, width, height }).toEqual({ format: 'jpeg', width: 1600, height: 400 });
  expect((await sharp(jpeg).stats()).channels[0].mean).toBeGreaterThan(250);
});
