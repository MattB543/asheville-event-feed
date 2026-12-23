import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { fetchPage } from './sources/fetch';
import { profilePicture } from './sources/instagram';
import type { FoodTruck } from './types';

/** Pixels on a side of a stored logo: twice its largest size on the page, for sharp screens */
const SIZE = 480;

export interface FoundLogo {
  truck: FoodTruck;
  /** "facebook", or the image's address on the truck's website */
  from: string;
  bytes: Buffer;
  look: string;
}

/**
 * Where Facebook serves a page's picture, by the number at the end of /profile.php?id=<number>,
 * /people/<name>/<number> and /p/<name>-<number>, or else by the page's name.
 */
export function facebookPicture(pageUrl: string): string {
  const { pathname, searchParams } = new URL(pageUrl);
  const [first] = pathname.split('/').filter(Boolean);
  const ending = ['people', 'p'].includes(first) ? pathname.match(/(\d+)\/?$/)?.[1] : null;
  const page = searchParams.get('id') ?? ending ?? first;
  return `https://graph.facebook.com/${page}/picture?width=${SIZE}&height=${SIZE}`;
}

/** Sites whose terms ban scraping */
const DONT_READ = ['streetfoodfinder.com'];

/** Where a site's own page says its picture is: share image, declared logo, app icon, a "logo" image */
const SITE_PICTURES = [
  /<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*content=["']([^"']+)/i,
  /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i,
  /"logo"\s*:\s*(?:\{[^}]*?"url"\s*:\s*)?"([^"]+)"/i,
  /<link[^>]+rel=["']apple-touch-icon[^"']*["'][^>]*href=["']([^"']+)/i,
  /<img[^>]+(?:class|id|alt)=["'][^"']*logo[^"']*["'][^>]*src=["']([^"']+)/i,
  /<img[^>]+src=["']([^"']*logo[^"']*)["']/i,
];

async function sitePictures(truck: FoodTruck): Promise<string[]> {
  if (!truck.websiteUrl || DONT_READ.some((host) => truck.websiteUrl!.includes(host))) return [];
  const html = await (await fetchPage(truck.websiteUrl, AbortSignal.timeout(30_000))).text();
  return SITE_PICTURES.flatMap((pattern) => {
    const src = pattern.exec(html)?.[1];
    if (!src || src.startsWith('data:')) return [];
    return [new URL(src.replace(/&amp;/g, '&'), truck.websiteUrl!).href];
  });
}

/** Bigger than any logo; these come from pages we don't control */
const MOST_BYTES = 10 * 1024 * 1024;

/** Many trucks have no Facebook picture, so a refused image is expected and not logged */
async function download(url: string): Promise<{ url: string; bytes: Buffer } | null> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!response?.ok || !response.body) return null;
  if (!response.headers.get('content-type')?.startsWith('image/')) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MOST_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  return { url: response.url, bytes: Buffer.concat(chunks) };
}

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

/** How a picture looks, 8x8 in grey: sites re-encode the same image, so its bytes can't say */
export async function looks(bytes: Buffer): Promise<string> {
  const grey = await sharp(bytes)
    .flatten({ background: '#ffffff' })
    .resize(8, 8, { fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer();
  const mean = grey.reduce((sum, v) => sum + v, 0) / grey.length;
  const bits = [...grey].map((v) => (v > mean ? '1' : '0')).join('');
  return BigInt(`0b${bits}`).toString(16).padStart(16, '0');
}

/** Two looks a re-encode apart */
export const sameLook = (a: string, b: string) =>
  [...(BigInt(`0x${a}`) ^ BigInt(`0x${b}`)).toString(2)].filter((bit) => bit === '1').length <= 6;

/** Smaller than this is a favicon or a button, not a logo */
const SMALLEST = 96;

async function bigEnough(bytes: Buffer): Promise<boolean> {
  const { width = 0, height = 0 } = await sharp(bytes)
    .metadata()
    .catch(() => ({ width: 0, height: 0 }));
  return Math.min(width, height) >= SMALLEST;
}

/** Facebook's picture first, then Instagram's, then the truck's website */
async function find(
  truck: FoodTruck,
  blank: string | null
): Promise<{ from: string; bytes: Buffer } | null> {
  const picture = truck.facebookUrl ? await download(facebookPicture(truck.facebookUrl)) : null;
  if (picture && !new URL(picture.url).hostname.startsWith('static.')) {
    if (sha(picture.bytes) !== blank) return { from: 'facebook', bytes: picture.bytes };
  }
  const instagram = await profilePicture(truck, AbortSignal.timeout(30_000)).catch(() => null);
  const fromInstagram = instagram ? await download(instagram) : null;
  if (fromInstagram && (await bigEnough(fromInstagram.bytes))) {
    return { from: 'instagram', bytes: fromInstagram.bytes };
  }
  for (const url of await sitePictures(truck).catch(() => [])) {
    const image = await download(url);
    if (image && (await bigEnough(image.bytes))) return { from: url, bytes: image.bytes };
  }
  return null;
}

/**
 * Each truck's logo where it looks like none we've seen for that truck, approved or rejected.
 * `seen` holds the looks we have, by truck key. `read` counts the trucks with a picture of their own.
 */
export async function findLogos(
  trucks: FoodTruck[],
  seen: Map<string, string[]>
): Promise<{ logos: FoundLogo[]; read: number }> {
  // Facebook's blank picture is one file; this profile shows it to anyone signed out
  const blankPicture = await download(
    `https://graph.facebook.com/4/picture?width=${SIZE}&height=${SIZE}`
  );
  const blank = blankPicture && sha(blankPicture.bytes);
  const found: { truck: FoodTruck; from: string; bytes: Buffer }[] = [];
  for (let i = 0; i < trucks.length; i += 8) {
    await Promise.all(
      trucks.slice(i, i + 8).map(async (truck) => {
        const picture = await find(truck, blank).catch(() => null);
        if (picture) found.push({ truck, ...picture });
      })
    );
  }

  // A picture several trucks share is a stand-in, not their logo
  const shared = new Map<string, number>();
  for (const { bytes } of found) shared.set(sha(bytes), (shared.get(sha(bytes)) ?? 0) + 1);
  const out: FoundLogo[] = [];
  let read = 0;
  for (const picture of found) {
    if (shared.get(sha(picture.bytes))! > 1) continue;
    // A picture that can't be read fails alone, not the whole check
    const look = await looks(picture.bytes).catch((error: unknown) => {
      console.error(`[Logos] Can't read ${picture.truck.key}'s picture:`, error);
      return null;
    });
    if (!look) continue;
    read++;
    const known = seen.get(picture.truck.key) ?? [];
    if (!known.some((other) => sameLook(other, look))) out.push({ ...picture, look });
  }
  return {
    logos: out.sort((a, b) => a.truck.key.localeCompare(b.truck.key)),
    read,
  };
}

/**
 * Trims the logo's margin and sets it on the colour most common along its edge, so the card's
 * tile can be that colour too. A photo has no such edge and fills its square.
 */
export async function prepareLogo(
  bytes: Buffer,
  crop?: { x: number; y: number; w: number; h: number }
): Promise<{ image: Buffer; bg: string }> {
  let source = sharp(bytes);
  if (crop) {
    const { width = 0, height = 0 } = await sharp(bytes).metadata();
    source = source.extract({
      left: Math.round(crop.x * width),
      top: Math.round(crop.y * height),
      width: Math.round(crop.w * width),
      height: Math.round(crop.h * height),
    });
  }
  const flat = await source.flatten({ background: '#ffffff' }).toBuffer();
  const trimmed = await sharp(flat)
    .trim({ threshold: 24 })
    .toBuffer()
    .catch(() => flat);
  const { data, info } = await sharp(trimmed).raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h, channels } = info;
  const buckets = new Map<string, { n: number; sum: [number, number, number] }>();
  const tally = (x: number, y: number) => {
    const i = (y * w + x) * channels;
    const rgb: [number, number, number] = [data[i], data[i + 1], data[i + 2]];
    const key = rgb.map((v) => Math.round(v / 24)).join(',');
    const bucket = buckets.get(key) ?? { n: 0, sum: [0, 0, 0] };
    bucket.n += 1;
    rgb.forEach((v, c) => (bucket.sum[c] += v));
    buckets.set(key, bucket);
  };
  for (let x = 0; x < w; x++) {
    tally(x, 0);
    tally(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    tally(0, y);
    tally(w - 1, y);
  }
  const top = [...buckets.values()].sort((a, b) => b.n - a.n)[0];
  const hex = (v: number) =>
    Math.round(v / top.n)
      .toString(16)
      .padStart(2, '0');
  const bg = `#${top.sum.map(hex).join('')}`;
  const photo = top.n < (w + h) * 2 * 0.5;
  const inner = photo ? SIZE : Math.round(SIZE * 0.42) * 2;
  const margin = (SIZE - inner) / 2;
  const image = await sharp(trimmed)
    .resize(inner, inner, { fit: 'contain', background: bg })
    .extend({ top: margin, bottom: margin, left: margin, right: margin, background: bg })
    .webp({ quality: 80 })
    .toBuffer();
  return { image, bg };
}
