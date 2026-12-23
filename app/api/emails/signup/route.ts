/**
 * Sign an address up for emails, no account: `{email, alerts: [{kind, filters, frequency}], place,
 * token?, website}`. Nothing is sent until the address's owner taps the link in the confirmation
 * email, and the answer is the same whether or not the address was already signed up.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { emailOffer } from '@/lib/config/env';
import { cleanRequest, MAX_ALERTS, SIGNUP_PLACES, type AlertRequest } from '@/lib/emails/filters';
import { cleanEmail, isToken, signUp } from '@/lib/emails/subscribers';
import { withoutQueryValues } from '@/lib/posthog/server';
import { clientIp } from '@/lib/utils/rate-limit';
import { isRecord } from '@/lib/utils/validation';

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(request: NextRequest) {
  const offer = emailOffer();
  if (!offer.alerts) return fail('Email sign-ups are closed right now.', 404);

  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body)) return fail('Something was missing. Please try again.', 400);
  // A field people never see; only a bot fills it in, and it is told all went well
  if (body.website) return NextResponse.json({ result: 'check-email' });

  const email = cleanEmail(body.email);
  if (!email) return fail('That doesn’t look like an email address.', 400);
  const place = SIGNUP_PLACES.find((option) => option === body.place);
  const alerts = Array.isArray(body.alerts) ? (body.alerts as unknown[]).map(cleanRequest) : [];
  const requests = alerts.filter((alert): alert is AlertRequest => alert !== null);
  if (
    !place ||
    requests.length === 0 ||
    requests.length < alerts.length ||
    requests.length > MAX_ALERTS ||
    (!offer.thursday && requests.some((alert) => alert.kind === 'thursday'))
  ) {
    return fail('We can’t set that one up. Try simpler words.', 400);
  }

  try {
    const result = await signUp({
      email,
      requests,
      place,
      ip: clientIp(request),
      token: isToken(body.token) ? body.token : undefined,
    });
    if (result === 'too-many') {
      return fail('That’s a lot of sign-ups in a row. Please try again in an hour.', 429);
    }
    if (result === 'full') {
      return fail(`You already have ${MAX_ALERTS} alerts. Remove one to add another.`, 409);
    }
    if (result === 'not-sent') {
      return fail('We couldn’t send the email just now. Please try again in a few minutes.', 502);
    }
    return NextResponse.json({ result });
  } catch (error) {
    // Stripped of the values it ran with, which include the address
    console.error('[Emails] Sign-up failed:', withoutQueryValues(error));
    return fail('Something went wrong. Please try again.', 500);
  }
}
