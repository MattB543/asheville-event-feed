import { NextResponse } from 'next/server';
import { emailOffer, env } from '@/lib/config/env';
import { startCronJob, completeCronJob, failCronJob } from '@/lib/cron/jobTracker';
import { sendDueEmails } from '@/lib/emails/send';
import { sendEmailAlertsFailedNotification } from '@/lib/notifications/slack';
import { withoutQueryValues } from '@/lib/posthog/server';
import { verifyAuthToken } from '@/lib/utils/auth';

export const maxDuration = 300;

// Sends the email alerts people signed up for without an account (lib/emails/send.ts): what is
// new for each daily alert, and on Thursdays the weekly alerts, the Thursday email and the Top 30.
// The second run, an hour later, sends only to people the first one didn't get to.
//
// Schedule: daily at 11:30 and 12:30 UTC (cron: "30 11,12 * * *"), from 6:30 or 7:30 AM Eastern
export async function GET(request: Request) {
  if (!verifyAuthToken(request.headers.get('authorization'), env.CRON_SECRET)) {
    return new NextResponse('Unauthorized', { status: 401 });
  }
  let runId: string | null = null;
  try {
    runId = await startCronJob('email-alerts');
  } catch (trackerErr) {
    console.error('[EmailAlerts] Failed to start cron job tracker:', trackerErr);
  }
  if (!emailOffer().alerts) {
    const skipped = {
      success: true,
      skipped: true,
      reason: 'EMAIL_POSTAL_ADDRESS is not set',
    };
    await completeCronJob(runId, skipped);
    return NextResponse.json(skipped);
  }
  try {
    const { problem, ...run } = await sendDueEmails();
    if (problem) {
      await failCronJob(runId, new Error(problem), run);
      await sendEmailAlertsFailedNotification(problem);
      return NextResponse.json({ success: false, error: problem, ...run }, { status: 500 });
    }
    await completeCronJob(runId, run);
    return NextResponse.json({ success: true, ...run });
  } catch (error) {
    // Without the values a failed query ran with: they can be addresses, and this is stored
    const safe = withoutQueryValues(error);
    console.error('[EmailAlerts] Job failed:', safe);
    await failCronJob(runId, safe);
    await sendEmailAlertsFailedNotification('The job broke before it finished');
    return NextResponse.json({ success: false, error: 'The job failed' }, { status: 500 });
  }
}
