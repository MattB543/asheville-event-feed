import { describe, expect, it } from 'vitest';
import {
  canvaText,
  imagesBetween,
  newestCalendarUpload,
  pageText,
  recentSquareUploads,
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
  it('WordPress: the newest calendar, full size', () => {
    const upload = (path: string) => `<img src="https://t.example/wp-content/uploads/${path}">`;
    const html = [
      '2026/11/November-calendar.png',
      '2026/12/December-Calendar-200x200.jpeg',
      '2026/12/December-Calendar.jpeg',
      '2026/12/Logo.png',
    ].map(upload);
    expect(newestCalendarUpload(html.join(' '), page)).toEqual([
      'https://t.example/wp-content/uploads/2026/12/December-Calendar.jpeg',
    ]);
    expect(() => newestCalendarUpload(upload('2026/12/Logo.png'), page)).toThrow(/No schedule/);
  });

  it('Square Online: only recent uploads, nothing when all are old', () => {
    const html = String.raw`"\/uploads\/b\/abc\/Calendar%20%285%29_1793644926.png" "\/uploads\/b\/abc\/logo_1714085330.png"`;
    expect(recentSquareUploads(html, page, new Date('2026-12-20'))).toEqual([
      'https://truck.example/uploads/b/abc/Calendar%20%285%29_1793644926.png',
    ]);
    expect(recentSquareUploads(html, page, new Date('2027-06-01'))).toEqual([]);
    expect(() => recentSquareUploads('<html></html>', page, new Date())).toThrow(/No schedule/);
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
