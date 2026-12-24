/**
 * One-tap unsubscribe for mail apps (the List-Unsubscribe header, RFC 8058): a POST to
 * /api/emails/unsubscribe?t=<token> stops everything, with no page and no sign-in. A person who
 * opens the address gets their page instead, where nothing has changed yet.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { isToken, stopAll } from '@/lib/emails/subscribers';
import { withoutQueryValues } from '@/lib/posthog/server';

export async function POST(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('t');
  try {
    if (isToken(token)) await stopAll(token);
    return new NextResponse(null, { status: 200 });
  } catch (error) {
    console.error('[Emails] Unsubscribe failed:', withoutQueryValues(error));
    return new NextResponse(null, { status: 500 });
  }
}

export function GET(request: NextRequest) {
  const page = new URL('/emails/manage', request.nextUrl);
  page.search = request.nextUrl.search;
  return NextResponse.redirect(page);
}
