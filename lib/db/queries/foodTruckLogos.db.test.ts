import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { foodTruckLogos } from '@/lib/db/schema';
import type * as Logos from '@/lib/food-trucks/logos';
import type { FoodTruck } from '@/lib/food-trucks/types';

// The finder asks Facebook, Instagram and the trucks' sites; here it finds what the test says
let logos: { truck: FoodTruck; from: string; bytes: Buffer; look: string }[] = [];
let read = 1;
vi.mock('@/lib/food-trucks/logos', async (original) => ({
  ...(await original<typeof Logos>()),
  findLogos: () => Promise.resolve({ logos, read }),
}));

const { checkLogos, getLogoImage, listLogosForReview, reviewLogo } =
  await import('./foodTruckLogos');

const rover = { key: 'rover', name: 'Rover' } as FoodTruck;
const picture = await sharp({
  create: { width: 200, height: 200, channels: 3, background: '#c03020' },
})
  .png()
  .toBuffer();
/** Runs the check with one logo to find; returns its row's id */
async function find(look: string): Promise<string> {
  logos = [{ truck: rover, from: 'facebook', bytes: picture, look }];
  await checkLogos([rover]);
  const [row] = await db
    .select({ id: foodTruckLogos.id })
    .from(foodTruckLogos)
    .where(eq(foodTruckLogos.look, look));
  return row.id;
}
const statuses = async () =>
  Object.fromEntries(
    (
      await db
        .select({ look: foodTruckLogos.look, status: foodTruckLogos.status })
        .from(foodTruckLogos)
    ).map((row) => [row.look, row.status])
  );

describe('food truck logos', () => {
  beforeEach(async () => {
    read = 1;
    await db.execute(sql`TRUNCATE food_truck_logos`);
  });

  it('waits for review even on the first run, on an empty table', async () => {
    logos = [{ truck: rover, from: 'facebook', bytes: picture, look: 'aa' }];
    expect(await checkLogos([rover])).toEqual({ added: [rover], failed: [], read: 1 });
    expect(await listLogosForReview()).toMatchObject([
      { truckKey: 'rover', status: 'pending', source: 'facebook' },
    ]);
  });

  it('replaces the live logo when a newer one is approved', async () => {
    const first = await find('aa');
    expect(await reviewLogo(first, true)).toBe(true);
    const second = await find('bb');
    expect(await reviewLogo(second, true)).toBe(true);
    expect(await statuses()).toEqual({ aa: 'replaced', bb: 'approved' });
    // The old one can't come back, and its picture is no longer served
    expect(await reviewLogo(first, true)).toBe(false);
    expect(await getLogoImage(first)).toBeNull();
    const live = await getLogoImage(second);
    expect(live?.live).toBe(true);
    expect((await sharp(live?.image).metadata()).format).toBe('webp');
    expect(await getLogoImage(await find('cc'))).toMatchObject({ live: false });
  });

  it('leaves one live when two are approved at the same moment', async () => {
    const [first, second] = [await find('aa'), await find('bb')];
    await Promise.all([reviewLogo(first, true), reviewLogo(second, true)]);
    expect(Object.values(await statuses()).sort()).toEqual(['approved', 'replaced']);
  });

  it('fails the run when no truck had a picture to read', async () => {
    logos = [];
    read = 0;
    await expect(checkLogos([rover])).rejects.toThrow("Couldn't read a picture");
  });

  it('names a picture it could not add, and fails when that is all of them', async () => {
    const bad = { truck: rover, from: 'facebook', bytes: Buffer.from('not a picture'), look: 'aa' };
    logos = [bad];
    await expect(checkLogos([rover])).rejects.toThrow("Couldn't add any of the 1 new logos");
    logos = [bad, { ...bad, bytes: picture, look: 'bb' }];
    expect(await checkLogos([rover])).toEqual({ added: [rover], failed: [rover], read: 1 });
  });
});
