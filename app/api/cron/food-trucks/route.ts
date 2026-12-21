import { NextResponse } from 'next/server';
import { env } from '@/lib/config/env';
import { verifyAuthToken } from '@/lib/utils/auth';
import { startCronJob, completeCronJob, failCronJob } from '@/lib/cron/jobTracker';
import { invalidateFoodTrucksCache } from '@/lib/db/queries/foodTrucks';
import { FOOD_TRUCK_PLACES, FOOD_TRUCKS } from '@/lib/food-trucks/directory';
import { refreshFoodTrucks } from '@/lib/food-trucks/refresh';
import { TRUCK_SOURCES } from '@/lib/food-trucks/sources/trucks';
import { VENUE_SOURCES } from '@/lib/food-trucks/sources/venues';

export const maxDuration = 800; // Sources get 90s each, six at a time

// Reads every food truck schedule into food_truck_stops (lib/food-trucks/refresh.ts). A source
// that fails keeps the stops it had; the run fails only when most of them do.
//
// Schedule: 09:10, 15:10 and 21:10 UTC (cron: "10 9,15,21 * * *")
export async function GET(request: Request) {
  if (!verifyAuthToken(request.headers.get('authorization'), env.CRON_SECRET)) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  let runId: string | null = null;
  try {
    runId = await startCronJob('food-trucks');
  } catch (trackerErr) {
    console.error('[FoodTrucks] Failed to start cron job tracker:', trackerErr);
  }

  try {
    const { sources, unmatchedTrucks, unmatchedPlaces } = await refreshFoodTrucks({
      sources: [...VENUE_SOURCES, ...TRUCK_SOURCES],
      trucks: FOOD_TRUCKS,
      places: FOOD_TRUCK_PLACES,
    });
    invalidateFoodTrucksCache();

    const failed = sources.filter((source) => !source.ok);
    // Counts only: /api/cron-status shows this to anyone, and an unmatched name can be a private
    // calendar entry. `npm run cron:health` lists the names from the table.
    const result = {
      stops: sources.reduce((total, source) => total + source.stops, 0),
      sources,
      unmatchedTrucks: unmatchedTrucks.length,
      unmatchedPlaces: unmatchedPlaces.length,
    };
    if (failed.length > sources.length / 2) {
      const error = `${failed.length} of ${sources.length} sources failed`;
      await failCronJob(runId, new Error(error), result);
      return NextResponse.json({ success: false, error, ...result }, { status: 500 });
    }
    await completeCronJob(runId, result);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('[FoodTrucks] Run failed:', error);
    await failCronJob(runId, error);
    return NextResponse.json({ success: false, error: String(error) }, { status: 500 });
  }
}
