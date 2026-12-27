import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { newsletterSettings } from '@/lib/db/schema';
import { accountUnsubscribe } from './accountUnsubscribe';
import { encodeUnsubscribeToken } from './unsubscribe-token';

it.each(['digest', 'top30'] as const)(
  'confirms %s without a login and only changes that subscription',
  async (topic) => {
    vi.stubEnv('CRON_SECRET', 'test');
    const userId = randomUUID();
    const token =
      topic === 'digest'
        ? encodeUnsubscribeToken(userId, 'digest')
        : encodeUnsubscribeToken(userId);
    const url = 'https://example.org/?token=' + token;
    const post = () =>
      new Request(url, { method: 'POST', body: new URLSearchParams({ confirm: 'yes' }) });
    const read = async () =>
      (await db.select().from(newsletterSettings).where(eq(newsletterSettings.userId, userId)))[0];
    try {
      await db
        .insert(newsletterSettings)
        .values({ userId, frequency: 'daily', top30Subscription: 'weekly' });
      expect((await accountUnsubscribe(new Request(url), topic)).status).toBe(200);
      expect(
        (await accountUnsubscribe(post(), topic === 'digest' ? 'top30' : 'digest')).status
      ).toBe(400);
      expect((await accountUnsubscribe(new Request(url, { method: 'POST' }), topic)).status).toBe(
        400
      );
      expect(await read()).toMatchObject({ frequency: 'daily', top30Subscription: 'weekly' });
      expect((await accountUnsubscribe(post(), topic)).status).toBe(200);
      const saved = await read();
      expect(saved).toMatchObject({
        frequency: topic === 'digest' ? 'none' : 'daily',
        top30Subscription: topic === 'top30' ? 'none' : 'weekly',
      });
      expect((await accountUnsubscribe(post(), topic)).status).toBe(200);
      expect(await read()).toEqual(saved);
    } finally {
      vi.unstubAllEnvs();
      await db.delete(newsletterSettings).where(eq(newsletterSettings.userId, userId));
    }
  }
);

it('records a disabled digest even before the legacy setting has been migrated', async () => {
  vi.stubEnv('CRON_SECRET', 'test');
  const userId = randomUUID();
  const url = 'https://example.org/?token=' + encodeUnsubscribeToken(userId, 'digest');
  try {
    const page = await accountUnsubscribe(new Request(url), 'digest');
    expect(page.headers.get('Referrer-Policy')).toBe('strict-origin');
    const response = await accountUnsubscribe(
      new Request(url, { method: 'POST', body: new URLSearchParams({ confirm: 'yes' }) }),
      'digest'
    );
    expect(response.status).toBe(200);
    const [saved] = await db
      .select()
      .from(newsletterSettings)
      .where(eq(newsletterSettings.userId, userId));
    expect(saved.frequency).toBe('none');
  } finally {
    vi.unstubAllEnvs();
    await db.delete(newsletterSettings).where(eq(newsletterSettings.userId, userId));
  }
});
