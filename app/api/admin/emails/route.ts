/**
 * The next Thursday email, for the admins: `{action: 'drop' | 'restore', issue, eventId}` changes
 * its picks, `{action: 'test'}` sends it to the admin asking and nobody else.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { emailOffer, env } from '@/lib/config/env';
import { nextIssueDate } from '@/lib/emails/picks';
import { digestEmail } from '@/lib/emails/templates';
import { loadThursdayIssue, setDropped } from '@/lib/emails/thursday';
import { sendOnStream } from '@/lib/notifications/postmark';
import { withoutQueryValues } from '@/lib/posthog/server';
import { createClient } from '@/lib/supabase/server';
import { isAdmin } from '@/lib/utils/admin';
import { isRecord } from '@/lib/utils/validation';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
  if (!isAdmin(user.id)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body: unknown = await request.json().catch(() => null);
  const action = isRecord(body) ? body.action : null;
  const issue = nextIssueDate();
  try {
    if (isRecord(body) && (action === 'drop' || action === 'restore')) {
      if (typeof body.eventId !== 'string' || !UUID.test(body.eventId)) {
        return NextResponse.json({ error: 'Which event?' }, { status: 400 });
      }
      if (body.issue !== issue) {
        return NextResponse.json(
          { error: 'That issue has gone out. Reload to see the next one.' },
          { status: 409 }
        );
      }
      await setDropped(issue, body.eventId, action === 'drop');
      return NextResponse.json({ ok: true });
    }
    if (action === 'test') {
      if (!emailOffer().alerts) {
        return NextResponse.json(
          { error: 'Set POSTMARK_BROADCAST_STREAM first. Nothing is sent without it.' },
          { status: 409 }
        );
      }
      if (!user.email) return NextResponse.json({ error: 'No address on file' }, { status: 400 });
      const { picks } = await loadThursdayIssue(issue);
      if (picks.length === 0) {
        return NextResponse.json({ error: 'There are no picks to send' }, { status: 409 });
      }
      // The links that would change a real subscriber's emails lead nowhere in a test
      const email = digestEmail({ thursday: picks, sections: [], top30: [] }, 'test');
      const outcome = await sendOnStream({
        to: user.email,
        ...email,
        subject: `[Test] ${email.subject}`,
        stream: env.POSTMARK_BROADCAST_STREAM!,
      });
      if (outcome === 'sent') return NextResponse.json({ ok: true });
      return NextResponse.json(
        { error: 'Postmark didn’t take it. Check the stream’s name and your address.' },
        { status: 502 }
      );
    }
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (error) {
    console.error('[AdminEmails] Failed:', withoutQueryValues(error));
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500 });
  }
}
