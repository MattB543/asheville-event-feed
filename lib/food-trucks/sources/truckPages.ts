/** Finds the schedule text or pictures on the pages Claude reads (scheduleReader.ts). */

import { fetchEventData } from '@/lib/scrapers/base';
import { decodeHtmlEntities } from '@/lib/utils/parsers';
import { fetchWithRetry } from '@/lib/utils/retry';
import type { ScheduleImage } from './scheduleReader';

/** Hosts that hang up on a browser's user agent coming from Node, and answer Node as itself */
const AS_OURSELVES = ['grushscajundinogrill.com'];

export function fetchPage(url: string, signal: AbortSignal): Promise<Response> {
  return AS_OURSELVES.includes(new URL(url).hostname)
    ? fetchWithRetry(url, { signal }, { maxRetries: 2 })
    : fetchEventData(url, { signal }, { maxRetries: 2 }, 'Food trucks');
}

/** A page's visible text, a line per block. Throws unless it mentions a schedule. */
export function pageText(html: string): string {
  const text = html
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(?:br|\/(?:p|div|li|h\d|tr))\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .split('\n')
    .map((line) => decodeHtmlEntities(line).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  return checkedText(text);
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

/** WordPress: the newest upload with "calendar" in its name, at full size */
export function newestCalendarUpload(html: string, page: string): string[] {
  const uploads = [
    ...html.matchAll(
      /https?:\/\/[^"'\s)]+\/wp-content\/uploads\/(\d{4}\/\d{2})\/[^"'\s)/]*calendar[^"'\s)/]*\.(?:png|jpe?g|webp)/gi
    ),
  ]
    .filter(([url]) => !/-\d+x\d+\.\w+$/.test(url))
    .sort((a, b) => b[1].localeCompare(a[1]));
  return found(
    uploads.slice(0, 1).map(([url]) => url),
    page
  );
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
 * named anything at all, so take what went up in the last 75 days; none means it's an old one.
 */
export function recentSquareUploads(html: string, page: string, now: Date): string[] {
  const uploads = [
    ...html.matchAll(/\\?\/uploads\\?\/b\\?\/[^"'\s]+?_(\d{10})\.(?:png|jpe?g|webp)/g),
  ];
  const urls = found(
    uploads.map(([path]) => path.replaceAll('\\', '')),
    page
  );
  const oldest = now.getTime() / 1000 - 75 * 86_400;
  return urls
    .filter((path) => Number(/_(\d{10})\.\w+$/.exec(path)![1]) > oldest)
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

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

export async function fetchImage(url: string, signal: AbortSignal): Promise<ScheduleImage> {
  const response = await fetchPage(url, signal);
  const header = response.headers.get('content-type') ?? '';
  const type = IMAGE_TYPES.find((known) => header.startsWith(known));
  if (!type) throw new Error(`${url} is not a picture (${header})`);
  return { type, base64: Buffer.from(await response.arrayBuffer()).toString('base64') };
}
