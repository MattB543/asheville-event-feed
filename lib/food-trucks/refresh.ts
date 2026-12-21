import { and, count, eq, gte, max, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { foodTruckStops } from '@/lib/db/schema';
import { getDateStringEastern } from '@/lib/utils/timezone';
import { addDays } from './hours';
import { normalizeName, placeMatcher, truckMatcher } from './match';
import type { FoodTruck, Place, RawStop, StopSource } from './types';

/**
 * Reads every schedule and stores its stops (docs/food-trucks/01-v1-spec.md, "Refresh rules").
 * Each source owns its rows: a good read replaces them from today on, and a failed one leaves
 * them alone, so `checked_at` is the last time the source confirmed the stop.
 */

export const HORIZON_DAYS = 60;
const SOURCE_TIMEOUT_MS = 90_000;
const SOURCES_AT_ONCE = 6;
/** This many upcoming stops don't vanish at once: an empty read is taken for a broken one... */
const WENT_EMPTY_MIN_STOPS = 3;
/** ...until no run has seen them for this long */
const WENT_EMPTY_DAYS = 3;

export type StopRow = typeof foodTruckStops.$inferInsert;

/** Where stops are kept. The tests and the dry run pass their own. */
export interface StopStore {
  /** The source's stored stops from `today` on: how many, and when it last confirmed them */
  upcoming(source: string, today: string): Promise<{ stops: number; checkedAt: Date | null }>;
  /** Replaces the source's stops from `today` on, all or nothing */
  replace(source: string, today: string, rows: StopRow[]): Promise<void>;
}

export const dbStopStore: StopStore = {
  async upcoming(source, today) {
    const [row] = await db
      .select({ stops: count(), checkedAt: max(foodTruckStops.checkedAt) })
      .from(foodTruckStops)
      .where(and(eq(foodTruckStops.source, source), gte(foodTruckStops.stopDate, today)));
    return row;
  },
  async replace(source, today, rows) {
    await db.transaction(async (tx) => {
      // Two overlapping runs would each delete the old rows and both insert
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`food-trucks:${source}`}))`);
      await tx
        .delete(foodTruckStops)
        .where(and(eq(foodTruckStops.source, source), gte(foodTruckStops.stopDate, today)));
      if (rows.length > 0) await tx.insert(foodTruckStops).values(rows);
    });
  },
};

export interface SourceStats {
  key: string;
  ok: boolean;
  stops: number;
  ms: number;
  error?: string;
}

export interface RefreshResult {
  sources: SourceStats[];
  /** "Name as written (source key)". Can be private: a calendar's entry may be no truck at all. */
  unmatchedTrucks: string[];
  unmatchedPlaces: string[];
}

export async function refreshFoodTrucks({
  sources,
  trucks,
  places,
  store = dbStopStore,
  now = new Date(),
  timeoutMs = SOURCE_TIMEOUT_MS,
}: {
  sources: StopSource[];
  trucks: FoodTruck[];
  places: Place[];
  store?: StopStore;
  now?: Date;
  timeoutMs?: number;
}): Promise<RefreshResult> {
  const today = getDateStringEastern(now);
  const until = addDays(today, HORIZON_DAYS);
  const matchTruck = truckMatcher(trucks);
  const matchPlace = placeMatcher(places);
  const unmatchedTrucks = new Set<string>();
  const unmatchedPlaces = new Set<string>();

  async function refreshSource(source: StopSource): Promise<number> {
    if (source.truckKey && !trucks.some((truck) => truck.key === source.truckKey)) {
      throw new Error(`truckKey "${source.truckKey}" is not in trucks.json`);
    }
    const venue = places.find((place) => place.key === source.placeKey);
    if (source.placeKey && !venue) {
      throw new Error(`placeKey "${source.placeKey}" is not in places.json`);
    }

    const raw = await withTimeout(timeoutMs, (signal) => source.read({ today, until, signal }));
    const rows = raw.flatMap((stop): StopRow[] => {
      const truckName = stop.truckName.trim();
      const placeName = venue?.name ?? (stop.placeName?.trim() || stop.address?.trim());
      if (!truckName || !placeName || !isDate(stop.date)) return [];
      if (stop.date < today || stop.date > until) return [];

      const truckKey = source.truckKey ?? matchTruck(truckName)?.key ?? null;
      const place = venue ?? matchPlace({ name: stop.placeName, address: stop.address });
      if (!truckKey) unmatchedTrucks.add(`${truckName} (${source.key})`);
      if (!place) unmatchedPlaces.add(`${placeName} (${source.key})`);
      return [
        {
          source: source.key,
          truckKey,
          truckName,
          stopDate: stop.date,
          ...stopTimes(stop),
          placeKey: place?.key ?? null,
          placeName,
          address: stop.address ?? null,
          lat: stop.lat ?? null,
          lng: stop.lng ?? null,
          url: stop.url ?? null,
          checkedAt: now,
        },
      ];
    });

    if (rows.length === 0) {
      const stored = await store.upcoming(source.key, today);
      const lastSeen = stored.checkedAt?.getTime() ?? 0;
      if (
        stored.stops >= WENT_EMPTY_MIN_STOPS &&
        now.getTime() - lastSeen < WENT_EMPTY_DAYS * 24 * 60 * 60 * 1000
      ) {
        throw new Error(`went empty: ${stored.stops} upcoming stops before, none now`);
      }
    }
    const stops = withoutDuplicates(rows);
    await store.replace(source.key, today, stops);
    return stops.length;
  }

  const stats: SourceStats[] = [];
  const queue = [...sources.entries()];
  async function work() {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [index, source] = next;
      const startedAt = Date.now();
      try {
        const stops = await refreshSource(source);
        stats[index] = { key: source.key, ok: true, stops, ms: Date.now() - startedAt };
      } catch (error) {
        console.error(`[FoodTrucks] ${source.key} failed:`, error);
        const ms = Date.now() - startedAt;
        stats[index] = { key: source.key, ok: false, stops: 0, ms, error: reason(error) };
      }
    }
  }
  await Promise.all(Array.from({ length: SOURCES_AT_ONCE }, work));

  return {
    sources: stats,
    unmatchedTrucks: [...unmatchedTrucks].sort(),
    unmatchedPlaces: [...unmatchedPlaces].sort(),
  };
}

/** The underlying error when there is one: Drizzle's own quotes the rows, fetch's says nothing. */
function reason(error: unknown): string {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  return (cause instanceof Error ? cause.message : String(cause)).slice(0, 300);
}

/** Aborts the read at the deadline, and stops waiting even for a reader that ignores the signal. */
async function withTimeout<T>(ms: number, read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`timed out after ${ms / 1000}s`);
      reject(error);
      controller.abort(error);
    }, ms);
  });
  try {
    return await Promise.race([read(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** A real calendar date: "2026-02-30" would come back as March 2 */
function isDate(date: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    !Number.isNaN(Date.parse(date)) &&
    new Date(date).toISOString().startsWith(date)
  );
}

function stopTimes({ start, end }: RawStop): { startTime: string | null; endTime: string | null } {
  const time = (value: string | null) =>
    value && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : null;
  return { startTime: time(start), endTime: time(end) };
}

/** One truck, date and place, whoever lists it */
export function stopKey(
  stop: Pick<StopRow, 'truckKey' | 'truckName' | 'stopDate' | 'placeKey' | 'placeName'>
): string {
  const truck = stop.truckKey ?? `?${normalizeName(stop.truckName)}`;
  const place = stop.placeKey ?? `?${normalizeName(stop.placeName)}`;
  return `${stop.stopDate}|${truck}|${place}`;
}

/** One row per truck, date, place and start time; a row with no time gives way to one with. */
export function withoutDuplicates(rows: StopRow[]): StopRow[] {
  const known = (row: StopRow) => (row.startTime ? 2 : 0) + (row.endTime ? 1 : 0);
  const seen = new Set<string>();
  return [...rows]
    .sort((a, b) => known(b) - known(a))
    .filter((row) => {
      const stop = stopKey(row);
      const slot = `${stop}|${row.startTime ?? ''}`;
      if (seen.has(slot) || (!row.startTime && seen.has(stop))) return false;
      seen.add(slot).add(stop);
      return true;
    });
}
