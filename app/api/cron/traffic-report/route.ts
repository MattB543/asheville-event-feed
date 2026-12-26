import { NextResponse } from 'next/server';
import { env, isSlackEnabled } from '@/lib/config/env';
import { verifyAuthToken } from '@/lib/utils/auth';
import { startCronJob, completeCronJob, failCronJob } from '@/lib/cron/jobTracker';
import { isPosthogReadable } from '@/lib/reports/posthog';
import { guessCauses, isNotable, readTrafficWeeks, trafficFacts } from '@/lib/reports/traffic';
import { sendTrafficReportNotification } from '@/lib/notifications/slack';

export const maxDuration = 300;

// Compares last week's visitors with the week before (PostHog) and, when they moved a lot, posts
// the numbers, the pages and sources that moved, and Claude's guesses at why to Slack.
//
// Schedule: Mondays 13:00 UTC (cron: "0 13 * * 1"), 8 or 9 AM Eastern
export async function GET(request: Request) {
  if (!verifyAuthToken(request.headers.get('authorization'), env.CRON_SECRET)) {
    return new NextResponse('Unauthorized', { status: 401 });
  }
  if (!isSlackEnabled() || !isPosthogReadable()) {
    return NextResponse.json({
      success: true,
      skipped: true,
      reason: 'SLACK_WEBHOOK, POSTHOG_PERSONAL_API_KEY or POSTHOG_PROJECT_ID is not set',
    });
  }

  let runId: string | null = null;
  try {
    runId = await startCronJob('traffic-report');
  } catch (trackerErr) {
    console.error('[TrafficReport] Failed to start cron job tracker:', trackerErr);
  }

  try {
    const weeks = await readTrafficWeeks();
    const notable = isNotable(weeks);
    if (notable) {
      const facts = trafficFacts(weeks);
      const causes = await guessCauses(weeks, facts);
      const text = causes ? `${facts}\n\n*Why, maybe*\n${causes}` : facts;
      if (!(await sendTrafficReportNotification(text))) throw new Error('Slack refused the post');
    }
    const result = { notable, before: weeks.before, after: weeks.after };
    await completeCronJob(runId, result);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('[TrafficReport] Run failed:', error);
    await failCronJob(runId, error);
    return NextResponse.json({ success: false, error: String(error) }, { status: 500 });
  }
}
