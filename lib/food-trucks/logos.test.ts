import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { FOOD_TRUCKS } from './directory';
import { facebookPicture, looks, prepareLogo, sameLook } from './logos';

const svg = (inner: string, background = '') =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400">${background}${inner}</svg>`
  );
const red = '<rect width="400" height="400" fill="#c03020"/>';
const badge = '<circle cx="200" cy="140" r="90" fill="#ffffff"/>';
const bar = '<rect x="40" y="260" width="320" height="100" fill="#ffffff"/>';
const png = (source: Buffer) => sharp(source).png().toBuffer();

describe('facebookPicture', () => {
  const page = (url: string) =>
    /^https:\/\/graph\.facebook\.com\/([^/]+)\/picture\?/.exec(facebookPicture(url))?.[1];

  it("reads the page out of each shape of Facebook's links", () => {
    expect(page('https://www.facebook.com/profile.php?id=61561234567890')).toBe('61561234567890');
    expect(page('https://www.facebook.com/people/Bigfoot-Longs/100083319513599/')).toBe(
      '100083319513599'
    );
    expect(page('https://www.facebook.com/p/Faithful-Flames-BBQ-61576417172744/')).toBe(
      '61576417172744'
    );
    expect(page('https://www.facebook.com/p/Runaway-Caf%C3%A9-61562229271533/')).toBe(
      '61562229271533'
    );
    expect(page('https://www.facebook.com/Truck.No9/')).toBe('Truck.No9');
  });

  it('finds a page in every truck’s link', () => {
    const links = FOOD_TRUCKS.flatMap((truck) => truck.facebookUrl ?? []);
    expect(links.length).toBeGreaterThan(50);
    const notPages = ['p', 'people', 'pages', 'groups', 'share', 'profile.php', undefined];
    expect(links.filter((link) => notPages.includes(page(link)))).toEqual([]);
  });
});

describe('looks', () => {
  it('knows a picture re-encoded at another size, and tells two apart', async () => {
    const original = await png(svg(badge, red));
    const again = await sharp(original).resize(180, 180).jpeg({ quality: 60 }).toBuffer();
    const other = await png(svg(bar, red));
    const look = await looks(original);
    expect(look).toMatch(/^[0-9a-f]{16}$/);
    expect(sameLook(look, await looks(again))).toBe(true);
    expect(sameLook(look, await looks(other))).toBe(false);
  });
});

describe('prepareLogo', () => {
  const size = async (image: Buffer) => {
    const { width, height, format } = await sharp(image).metadata();
    return [width, height, format];
  };

  it('sets the logo on the colour along its edge', async () => {
    const { image, bg } = await prepareLogo(await png(svg(badge + bar, red)));
    expect(bg).toBe('#c03020');
    expect(await size(image)).toEqual([480, 480, 'webp']);
  });

  it('puts a transparent logo on white, and reads a grey one', async () => {
    const clear = await png(svg('<rect x="100" y="100" width="200" height="120" fill="#204080"/>'));
    expect(await size((await prepareLogo(clear)).image)).toEqual([480, 480, 'webp']);
    const grey = await sharp(svg(badge, red)).greyscale().png().toBuffer();
    const { bg } = await prepareLogo(grey);
    expect(bg).toMatch(/^#([0-9a-f]{2})\1\1$/);
  });

  it('keeps only the part a crop names', async () => {
    const halves = svg('<rect width="200" height="400" fill="#20a040"/>', red);
    const { bg } = await prepareLogo(await png(halves), { x: 0, y: 0, w: 0.5, h: 1 });
    expect(bg).toBe('#20a040');
  });
});
