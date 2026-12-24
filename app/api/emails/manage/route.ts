/**
 * Someone's own emails, by the private token in every email we send them: `{token, action}`, and
 * for one alert `{alertId, frequency?}`. `confirm` takes `until`, the time in the confirmation
 * link, and turns on only what was asked for by then. Answers with what they get now, and `blocked`
 * when their emails were turned back on but Postmark still refuses the address. Everything is a
 * POST, so a mail scanner that fetches links changes nothing.
 */

import { NextResponse, type NextRequest } from 'next/server';
import {
  confirmAlerts,
  deleteAddress,
  isToken,
  loadManageView,
  removeAlert,
  resumeAlerts,
  setFrequency,
  stopAll,
} from '@/lib/emails/subscribers';
import { withoutQueryValues } from '@/lib/posthog/server';
import { isRecord } from '@/lib/utils/validation';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body) || !isToken(body.token)) {
    return NextResponse.json({ error: 'That link isn’t complete.' }, { status: 400 });
  }
  const { token, action, frequency } = body;
  const until = Number.isSafeInteger(body.until) ? new Date(body.until as number) : null;
  const alertId = typeof body.alertId === 'string' && UUID.test(body.alertId) ? body.alertId : null;

  let blocked = false;
  try {
    if (action === 'confirm' && until) blocked = !(await confirmAlerts(token, until));
    else if (action === 'stop') await stopAll(token);
    else if (action === 'resume') blocked = !(await resumeAlerts(token));
    else if (action === 'delete') await deleteAddress(token);
    else if (action === 'remove' && alertId) await removeAlert(token, alertId);
    else if (action === 'frequency' && alertId && (frequency === 'daily' || frequency === 'weekly'))
      await setFrequency(token, alertId, frequency);
    else if (action !== 'view') {
      return NextResponse.json({ error: 'Unknown change' }, { status: 400 });
    }
    // Null once the address is deleted, or when the link is from before that
    return NextResponse.json({ view: await loadManageView(token), blocked });
  } catch (error) {
    console.error('[Emails] Change failed:', withoutQueryValues(error));
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
