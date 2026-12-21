import { revalidateTag, unstable_cache } from 'next/cache';
import { gte, max } from 'drizzle-orm';
import { db } from '@/lib/db';
import { foodTruckStops } from '@/lib/db/schema';
import { FOOD_TRUCK_PLACES, FOOD_TRUCKS } from '@/lib/food-trucks/directory';
import { addDays } from '@/lib/food-trucks/hours';
import { stopKey } from '@/lib/food-trucks/refresh';
import { TRUCK_SOURCES } from '@/lib/food-trucks/sources/trucks';
import { VENUE_SOURCES } from '@/lib/food-trucks/sources/venues';
import type {
  FoodTruck,
  FoodTrucksData,
  Place,
  StopSource,
  TruckStop,
} from '@/lib/food-trucks/types';
import { getTodayStringEastern } from '@/lib/utils/timezone';

/** What /food-trucks reads (docs/food-trucks/01-v1-spec.md, "Read rules"). */

/** A stop its source hasn't confirmed for this long is hidden */
const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** A stored stop as cached: JSON-safe, so `checkedAt` is an ISO string */
export type StoredStop = Omit<typeof foodTruckStops.$inferSelect, 'checkedAt'> & {
  checkedAt: string;
};

interface StoredStops {
  rows: StoredStop[];
  updatedAt: string | null;
}

async function queryStoredStops(since: string): Promise<StoredStops> {
  const [rows, [newest]] = await Promise.all([
    db.select().from(foodTruckStops).where(gte(foodTruckStops.stopDate, since)),
    db.select({ checkedAt: max(foodTruckStops.checkedAt) }).from(foodTruckStops),
  ]);
  return {
    rows: rows.map((row) => ({ ...row, checkedAt: row.checkedAt.toISOString() })),
    updatedAt: newest.checkedAt?.toISOString() ?? null,
  };
}

// Only the rows are cached: the cache outlives a deploy, and the directory changes with one.
// Bump the version when the shape of StoredStops changes.
const getStoredStops = unstable_cache(queryStoredStops, ['food-truck-stops', 'v1'], {
  tags: ['food-trucks'],
  revalidate: 3600,
});

/** Call after a refresh, from a route: revalidateTag doesn't work in a script. */
export function invalidateFoodTrucksCache(): void {
  try {
    revalidateTag('food-trucks', 'default');
  } catch (error) {
    console.error('[Cache] Failed to invalidate food trucks:', error);
  }
}

export async function getFoodTrucksData(): Promise<FoodTrucksData> {
  const today = getTodayStringEastern();
  // Yesterday's too: one that runs past midnight is still on in the small hours
  const { rows, updatedAt } = await getStoredStops(addDays(today, -1));
  const stops = mergeStops(rows, {
    sources: [...VENUE_SOURCES, ...TRUCK_SOURCES],
    trucks: FOOD_TRUCKS,
    places: FOOD_TRUCK_PLACES,
    now: new Date(),
  });
  return {
    trucks: FOOD_TRUCKS,
    stops: stops.filter(
      ({ date, start, end }) => date >= today || (start !== null && end !== null && end <= start)
    ),
    updatedAt,
  };
}

/**
 * The stops the page may show, one per truck, date and place (more when a source lists two shifts).
 * Drops stale rows, rows of a source that no longer exists, and names we don't know unless the
 * source is trusted.
 */
export function mergeStops(
  rows: StoredStop[],
  {
    sources,
    trucks,
    places,
    now,
  }: { sources: StopSource[]; trucks: FoodTruck[]; places: Place[]; now: Date }
): TruckStop[] {
  const sourceByKey = new Map(sources.map((source) => [source.key, source]));
  const truckByKey = new Map(trucks.map((truck) => [truck.key, truck]));
  // One object for all of a place's stops, so the page's data holds it once
  const placeByKey = new Map(
    places.map(({ key, name, address, town, lat, lng }) => [
      key,
      { key, name, address, town, lat, lng },
    ])
  );

  // The same stop's rows, by source
  const groups = new Map<string, Map<StopSource, StoredStop[]>>();
  for (const row of rows) {
    const source = sourceByKey.get(row.source);
    if (!source || now.getTime() - Date.parse(row.checkedAt) > STALE_AFTER_MS) continue;
    if (!source.trusted && !truckByKey.has(row.truckKey ?? '')) continue;
    const key = stopKey(row);
    const bySource = groups.get(key) ?? new Map<StopSource, StoredStop[]>();
    bySource.set(source, [...(bySource.get(source) ?? []), row]);
    groups.set(key, bySource);
  }

  const stops = [...groups.values()].flatMap((bySource) => {
    // A source with times first, then the venue's own calendar
    const rank = ([source, listed]: [StopSource, StoredStop[]]) =>
      (listed.some((row) => row.startTime) ? 2 : 0) + (source.placeKey ? 1 : 0);
    const ranked = [...bySource].sort((a, b) => rank(b) - rank(a));
    const links = ranked.map(([source, listed]) => ({
      name: source.name,
      url: listed[0].url ?? source.pageUrl,
    }));
    return ranked[0][1].map((row): TruckStop => {
      const truck = truckByKey.get(row.truckKey ?? '');
      return {
        truckKey: truck?.key ?? null,
        truckName: truck?.name ?? row.truckName,
        date: row.stopDate,
        start: row.startTime,
        end: row.endTime,
        place: placeByKey.get(row.placeKey ?? '') ?? {
          key: null,
          name: row.placeName,
          address: row.address,
          town: null,
          lat: row.lat,
          lng: row.lng,
        },
        sources: links,
      };
    });
  });

  return stops.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.start ?? '99').localeCompare(b.start ?? '99') ||
      a.place.name.localeCompare(b.place.name) ||
      a.truckName.localeCompare(b.truckName)
  );
}
