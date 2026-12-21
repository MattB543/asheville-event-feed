/** Finds the schedule text or pictures on the pages Claude reads (scheduleReader.ts). */

import sharp from 'sharp';
import { addDays } from '../hours';
import { fetchPage } from './fetch';
import { htmlLines } from './parse';

/** A page's visible text, a line per block. Throws unless it mentions a schedule. */
export function pageText(html: string): string {
  return checkedText(htmlLines(html).join('\n'));
}

/** A Canva site draws itself in the browser, but its text is in the page's own data. */
export function canvaText(html: string): string {
  const lines = [...html.matchAll(/"((?:[^"\\]|\\.)*?)\\\\n"/g)].map(([, line]) =>
    line.replace(/\\+(["'])/g, '$1').trim()
  );
  return checkedText(lines.filter(Boolean).join('\n'));
}

function checkedText(text: string): string {
  if (!/schedule|upcoming/i.test(text)) throw new Error('The page no longer mentions a schedule');
  return text.slice(0, 15_000);
}

function found(urls: string[], page: string): string[] {
  if (urls.length === 0) throw new Error(`No schedule picture on ${page}`);
  return [...new Set(urls)];
}

/**
 * WordPress: the newest uploads with "calendar" in their name, at full size. Next month's goes up
 * beside this month's, so take three; none from this month or the last two means they're old ones.
 */
export function newestCalendarUploads(html: string, page: string, today: string): string[] {
  const uploads = html.matchAll(
    /https?:\/\/[^"'\s)]+\/wp-content\/uploads\/(\d{4}\/\d{2})\/[^"'\s)/]*calendar[^"'\s)/]*\.(?:png|jpe?g|webp)/gi
  );
  const month = new Map([...uploads].map(([url, uploaded]) => [url, uploaded.replace('/', '-')]));
  return found(
    [...month.keys()].filter((url) => !/-\d+x\d+\.\w+$/.test(url)),
    page
  )
    .filter((url) => month.get(url)! >= addDays(today, -60).slice(0, 7))
    .sort((a, b) => month.get(b)!.localeCompare(month.get(a)!))
    .slice(0, 3);
}

/** The pictures between two headings of a page */
export function imagesBetween(html: string, from: string, to: string, page: string): string[] {
  const start = html.indexOf(from);
  const end = html.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`${page} has changed`);
  const images = html.slice(start, end).matchAll(/<img\b[^>]*?\ssrc="(https?:[^"]+)"/g);
  return found(
    [...images].map((match) => match[1]),
    page
  );
}

/**
 * Square Online: upload names end in the second they were uploaded. The schedule is a picture
 * named anything at all, so take the last four to go up, if in the last 75 days; none means it's
 * an old one.
 */
export function recentSquareUploads(html: string, page: string, today: string): string[] {
  const uploads = [
    ...html.matchAll(/\\?\/uploads\\?\/b\\?\/[^"'\s]+?_(\d{10})\.(?:png|jpe?g|webp)/g),
  ];
  const urls = found(
    uploads.map(([path]) => path.replaceAll('\\', '')),
    page
  );
  const uploadedAt = (path: string) => Number(/_(\d{10})\.\w+$/.exec(path)![1]);
  const oldest = Date.parse(addDays(today, -75)) / 1000;
  return urls
    .filter((path) => uploadedAt(path) > oldest)
    .sort((a, b) => uploadedAt(b) - uploadedAt(a))
    .slice(0, 4)
    .map((path) => new URL(path, page).href);
}

/** Wix: the picture named "... Schedule.png", asked for as a JPEG the model can take */
export function wixSchedule(html: string, page: string): string[] {
  const names = html.matchAll(
    /https:\/\/static\.wixstatic\.com\/media\/([\w~.]+)\/v1\/[^"'\s]*schedule[^"'\s/]*\.(?:png|jpe?g|webp)/gi
  );
  return found(
    [...names].map(
      ([, id]) => `https://static.wixstatic.com/media/${id}/v1/fit/w_1200,h_1600,q_90/schedule.jpg`
    ),
    page
  );
}

/** A picture as Claude takes it: base64 JPEG, small enough whatever was uploaded. */
export async function shrinkImage(image: ArrayBuffer): Promise<string> {
  const jpeg = await sharp(image)
    .rotate()
    .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: 'white' })
    .jpeg({ quality: 85 })
    .toBuffer();
  return jpeg.toString('base64');
}

export async function fetchImage(url: string, signal: AbortSignal): Promise<string> {
  return shrinkImage(await (await fetchPage(url, signal)).arrayBuffer());
}
