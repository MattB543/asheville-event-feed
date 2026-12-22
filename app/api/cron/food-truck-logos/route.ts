import { NextResponse } from 'next/server';
import { env } from '@/lib/config/env';
import { verifyAuthToken } from '@/lib/utils/auth';
import { startCronJob, completeCronJob, failCronJob } from '@/lib/cron/jobTracker';
import { checkLogos } from '@/lib/db/queries/foodTruckLogos';
import { invalidateFoodTrucksCache } from '@/lib/db/queries/foodTrucks';
import { FOOD_TRUCKS } from '@/lib/food-trucks/directory';
import { notifyLogosWaiting } from '@/lib/notifications/foodTruckLogos';

export const maxDuration = 300;

// Weekly: adds each truck's new or changed logo for an admin to approve at /admin/food-truck-logos.
// Nothing shows on the site until then.
//
// Schedule: Mondays 14:00 UTC (cron: "0 14 * * 1")
export async function GET(request: Request) {
  if (!verifyAuthToken(request.headers.get('authorization'), env.CRON_SECRET)) {
    return new NextResponse('Unauthorized', { status: 401 });
  }

  let runId: string | null = null;
  try {
    runId = await startCronJob('food-truck-logos');
  } catch (trackerErr) {
    console.error('[FoodTruckLogos] Failed to start cron job tracker:', trackerErr);
  }

  try {
    const { trucks, approved } = await checkLogos(FOOD_TRUCKS);
    const result = { [approved ? 'approved' : 'waiting']: trucks.map((truck) => truck.key) };
    if (approved) invalidateFoodTrucksCache();
    else if (trucks.length > 0) await notifyLogosWaiting(trucks);
    await completeCronJob(runId, result);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('[FoodTruckLogos] Run failed:', error);
    await failCronJob(runId, error);
    return NextResponse.json({ success: false, error: String(error) }, { status: 500 });
  }
}
