import { and, eq, ne } from 'drizzle-orm';
import { db } from '@/lib/db';
import { newsletterSettings } from '@/lib/db/schema';
import { decodeUnsubscribeToken, type EmailTopic } from './unsubscribe-token';

// Render without the app's analytics scripts. Only static strings enter this document.
function page(message: string, status: number, confirm = false) {
  return new Response(
    `<!doctype html><html lang="en"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>AVL GO email preferences</title>
  <style>body{font:1.1rem/1.6 system-ui;margin:12vh auto;padding:1.5rem;max-width:30rem;color:#19333a}button{font:inherit;cursor:pointer;border:none;border-radius:.5rem;background:#125450;color:white;padding:.6rem 1.2rem}a{color:#125450}</style>
  </head><body><main><strong>AVL GO</strong><h1>Email preferences</h1><p>${message}</p>
  ${confirm ? '<form method="post"><button type="submit" name="confirm" value="yes">Unsubscribe</button></form>' : ''}
  <p><a href="/profile">Manage email settings</a></p></main></body></html>`,
    {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'strict-origin',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        'X-Robots-Tag': 'noindex',
      },
    }
  );
}

export async function accountUnsubscribe(request: Request, topic: EmailTopic) {
  const token = new URL(request.url).searchParams.get('token');
  const userId = token && decodeUnsubscribeToken(token, topic);
  if (!userId)
    return page('This link is invalid or has expired. Sign in to manage your emails.', 400);
  const label = topic === 'top30' ? 'Top 30 emails' : 'event digests';
  if (request.method !== 'POST')
    return page(
      'Stop receiving ' + label + '? Your other subscriptions will stay the same.',
      200,
      true
    );

  const form = await request.formData().catch(() => null);
  if (form?.get('confirm') !== 'yes')
    return page('Please confirm to unsubscribe from ' + label + '.', 400, true);
  try {
    if (topic === 'digest') {
      // A disabled row also prevents the old user_preferences setting being migrated back in.
      await db
        .insert(newsletterSettings)
        .values({ userId, frequency: 'none' })
        .onConflictDoUpdate({
          target: newsletterSettings.userId,
          set: { frequency: 'none', updatedAt: new Date() },
          setWhere: ne(newsletterSettings.frequency, 'none'),
        });
    } else {
      await db
        .update(newsletterSettings)
        .set({ top30Subscription: 'none', updatedAt: new Date() })
        .where(
          and(
            eq(newsletterSettings.userId, userId),
            ne(newsletterSettings.top30Subscription, 'none')
          )
        );
    }
    return page('You are unsubscribed from ' + label + '.', 200);
  } catch {
    return page('We could not save your request. Please try again.', 503, true);
  }
}
