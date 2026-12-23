import { unstable_cache } from 'next/cache';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { foodTruckLogos } from '@/lib/db/schema';
import { findLogos, prepareLogo } from '@/lib/food-trucks/logos';
import type { FoodTruck, TruckLogo } from '@/lib/food-trucks/types';

export type LogoStatus = 'pending' | 'approved' | 'rejected' | 'replaced';

/** Where the page loads a logo from: the id changes with the picture, so it can be cached for good */
export const logoUrl = (id: string) => `/food-trucks/logos/${id}.webp`;

/**
 * Adds each truck's new or changed logo as waiting for review, and returns those trucks. A picture
 * already seen for a truck is never added again. Throws when no truck had a picture to read: some
 * always do, so the sites must be refusing us.
 */
export async function checkLogos(
  trucks: FoodTruck[]
): Promise<{ added: FoodTruck[]; read: number }> {
  const rows = await db
    .select({ truckKey: foodTruckLogos.truckKey, look: foodTruckLogos.look })
    .from(foodTruckLogos);
  const seen = new Map<string, string[]>();
  for (const { truckKey, look } of rows) seen.set(truckKey, [...(seen.get(truckKey) ?? []), look]);

  const { logos, read } = await findLogos(trucks, seen);
  if (read === 0) throw new Error("Couldn't read a picture for any truck");
  const added: FoodTruck[] = [];
  for (const { truck, from, bytes, look } of logos) {
    // A hand-picked crop holds only for the picture it was picked on
    const crop = truck.logoCrop?.from === from ? truck.logoCrop : undefined;
    try {
      const { image, bg } = await prepareLogo(bytes, crop);
      await db
        .insert(foodTruckLogos)
        .values({ truckKey: truck.key, status: 'pending', source: from, look, bg, image });
      added.push(truck);
    } catch (error) {
      // One bad picture fails alone; the next run tries it again
      console.error(`[Logos] Couldn't add ${truck.key}'s logo:`, error);
    }
  }
  return { added, read };
}

async function queryLiveLogos(): Promise<Record<string, TruckLogo>> {
  const rows = await db
    .select({ id: foodTruckLogos.id, truckKey: foodTruckLogos.truckKey, bg: foodTruckLogos.bg })
    .from(foodTruckLogos)
    .where(eq(foodTruckLogos.status, 'approved'));
  return Object.fromEntries(
    rows.map(({ id, truckKey, bg }) => [truckKey, { url: logoUrl(id), bg }])
  );
}

/** Each truck's approved logo, by truck key. Cleared with the food trucks cache. */
export const getLiveLogos = unstable_cache(queryLiveLogos, ['food-truck-logos', 'v1'], {
  tags: ['food-trucks'],
  revalidate: 3600,
});

export interface ReviewLogo {
  id: string;
  truckKey: string;
  status: LogoStatus;
  source: string;
  bg: string;
  foundAt: Date;
}

/** Logos waiting for a look, then the live ones, newest first */
export function listLogosForReview(): Promise<ReviewLogo[]> {
  return db
    .select({
      id: foodTruckLogos.id,
      truckKey: foodTruckLogos.truckKey,
      status: foodTruckLogos.status,
      source: foodTruckLogos.source,
      bg: foodTruckLogos.bg,
      foundAt: foodTruckLogos.foundAt,
    })
    .from(foodTruckLogos)
    .where(inArray(foodTruckLogos.status, ['pending', 'approved']))
    .orderBy(desc(foodTruckLogos.foundAt)) as Promise<ReviewLogo[]>;
}

/**
 * Approving puts a logo live in place of the truck's last one; rejecting takes it down, or keeps
 * it from going up. Returns false when there is no such logo waiting or live.
 */
export async function reviewLogo(id: string, approve: boolean): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [logo] = await tx
      .select({ truckKey: foodTruckLogos.truckKey })
      .from(foodTruckLogos)
      .where(eq(foodTruckLogos.id, id));
    if (!logo) return false;
    // Locks all of the truck's logos, so two approvals at once can't leave two of them live
    const logos = await tx
      .select({ id: foodTruckLogos.id, status: foodTruckLogos.status })
      .from(foodTruckLogos)
      .where(eq(foodTruckLogos.truckKey, logo.truckKey))
      .orderBy(foodTruckLogos.id)
      .for('update');
    const status = logos.find((row) => row.id === id)?.status;
    if (status !== 'pending' && status !== 'approved') return false;
    const reviewedAt = new Date();
    if (approve) {
      await tx
        .update(foodTruckLogos)
        .set({ status: 'replaced', reviewedAt })
        .where(
          and(eq(foodTruckLogos.truckKey, logo.truckKey), eq(foodTruckLogos.status, 'approved'))
        );
    }
    await tx
      .update(foodTruckLogos)
      .set({ status: approve ? 'approved' : 'rejected', reviewedAt })
      .where(eq(foodTruckLogos.id, id));
    return true;
  });
}

/** A logo's picture, while it is waiting or live */
export async function getLogoImage(id: string): Promise<Buffer | null> {
  const [row] = await db
    .select({ image: foodTruckLogos.image })
    .from(foodTruckLogos)
    .where(and(eq(foodTruckLogos.id, id), inArray(foodTruckLogos.status, ['pending', 'approved'])));
  return row?.image ?? null;
}
