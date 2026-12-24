import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { emailAlerts, emailSubscribers } from '@/lib/db/schema';

const sendOnStream = vi.fn();
const liftSuppression = vi.fn();
vi.mock('@/lib/notifications/postmark', () => ({ sendOnStream, liftSuppression }));

const signup = await import('./signup/route');
const manage = await import('./manage/route');
const unsubscribe = await import('./unsubscribe/route');

const post = (path: string, body: unknown) =>
  new NextRequest(`https://www.avlgo.com/api/emails/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.9.0.1' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const JAZZ = { kind: 'search', filters: { search: 'jazz' }, frequency: 'daily' };
const signUp = (body: object = {}) =>
  signup.POST(post('signup', { email: 'pat@example.com', place: 'feed', alerts: [JAZZ], ...body }));
const subscriber = async () => (await db.select().from(emailSubscribers))[0];
const act = (token: string, action: string, more: object = {}) =>
  manage.POST(post('manage', { token, action, ...more }));
const confirm = (token: string) => act(token, 'confirm', { until: Date.now() });

beforeEach(async () => {
  process.env.POSTMARK_API_KEY = 'test-key';
  process.env.POSTMARK_FROM_EMAIL = 'hello@example.com';
  process.env.POSTMARK_BROADCAST_STREAM = 'alerts';
  process.env.EMAIL_POSTAL_ADDRESS = '1 Example St, Asheville, NC';
  process.env.THURSDAY_EMAIL_ENABLED = '';
  sendOnStream.mockReset().mockResolvedValue('sent');
  liftSuppression.mockReset().mockResolvedValue(true);
  await db.execute(sql`TRUNCATE email_subscribers, email_signups CASCADE`);
});

describe('POST /api/emails/signup', () => {
  it('gives a new address and a known one the same answer', async () => {
    const first = await signUp();
    await confirm((await subscriber()).token);
    const again = await signUp();
    const answers = await Promise.all([first.json(), again.json()]);
    expect([first.status, again.status]).toEqual([200, 200]);
    expect(answers[0]).toEqual({ result: 'check-email' });
    expect(answers[1]).toEqual(answers[0]);
    // The confirmation answers something they did, so it goes on the account mail stream
    expect(sendOnStream.mock.calls[0][0]).toMatchObject({
      to: 'pat@example.com',
      stream: 'outbound',
    });
  });

  it('is closed without a Broadcast stream or a postal address, and doesn’t take the Thursday email while it’s off', async () => {
    expect((await signUp({ alerts: [{ kind: 'thursday' }] })).status).toBe(400);
    process.env.THURSDAY_EMAIL_ENABLED = 'true';
    expect((await signUp({ alerts: [{ kind: 'thursday' }] })).status).toBe(200);
    process.env.POSTMARK_BROADCAST_STREAM = '';
    expect((await signUp()).status).toBe(404);
    process.env.POSTMARK_BROADCAST_STREAM = 'alerts';
    process.env.EMAIL_POSTAL_ADDRESS = '';
    expect((await signUp()).status).toBe(404);
  });

  it('refuses bad input and quietly ignores bots', async () => {
    expect((await signup.POST(post('signup', 'not json'))).status).toBe(400);
    expect((await signUp({ email: 'nope' })).status).toBe(400);
    expect((await signUp({ alerts: [] })).status).toBe(400);
    expect((await signUp({ alerts: [{ kind: 'search', filters: {} }] })).status).toBe(400);
    expect((await signUp({ place: 'elsewhere' })).status).toBe(400);
    expect((await signUp({ website: 'http://spam.example' })).status).toBe(200);
    expect(await db.select().from(emailSubscribers)).toEqual([]);
    expect(sendOnStream).not.toHaveBeenCalled();
  });

  it('says so when the email couldn’t be sent', async () => {
    sendOnStream.mockResolvedValue('refused');
    expect((await signUp()).status).toBe(502);
  });
});

describe('POST /api/emails/manage', () => {
  it('confirms, changes, stops, restarts and deletes with the token alone', async () => {
    await signUp();
    const { token } = await subscriber();
    const view = async (response: Response) =>
      ((await response.json()) as { view: { status: string; alerts: { id: string }[] } }).view;

    expect((await view(await act(token, 'view'))).status).toBe('pending');
    const confirmed = await view(await confirm(token));
    expect(confirmed).toMatchObject({
      email: 'pat@example.com',
      status: 'confirmed',
      alerts: [{ label: 'Events matching “jazz”', frequency: 'daily', waiting: false }],
    });
    const alertId = confirmed.alerts[0].id;
    expect(
      (await view(await act(token, 'frequency', { alertId, frequency: 'weekly' }))).alerts[0]
    ).toMatchObject({ frequency: 'weekly' });
    expect((await view(await act(token, 'stop'))).status).toBe('unsubscribed');
    expect((await view(await act(token, 'resume'))).status).toBe('confirmed');
    expect((await view(await act(token, 'remove', { alertId }))).alerts).toEqual([]);
    expect(await view(await act(token, 'delete'))).toBeNull();
    expect(await view(await act(token, 'view'))).toBeNull();
  });

  it('says when the emails are back on but Postmark still refuses the address', async () => {
    await signUp();
    const { token } = await subscriber();
    expect(await (await confirm(token)).json()).toMatchObject({ blocked: false });
    await act(token, 'stop');
    liftSuppression.mockResolvedValue(false);
    expect(await (await act(token, 'resume')).json()).toMatchObject({
      blocked: true,
      view: { status: 'confirmed' },
    });
  });

  it('refuses a broken token or an unknown change', async () => {
    await signUp();
    const { token } = await subscriber();
    expect((await act('short', 'view')).status).toBe(400);
    expect((await act(token, 'explode')).status).toBe(400);
    expect((await act(token, 'confirm')).status).toBe(400);
    expect((await act(token, 'remove', { alertId: 'x' })).status).toBe(400);
    expect((await act(token, 'frequency', { alertId: crypto.randomUUID() })).status).toBe(400);
  });
});

describe('/api/emails/unsubscribe', () => {
  const url = (token: string) => `https://www.avlgo.com/api/emails/unsubscribe?t=${token}`;

  it('stops everything on the mail app’s own POST, with no cookie or page', async () => {
    await signUp();
    const { token } = await subscriber();
    await confirm(token);
    const response = await unsubscribe.POST(
      new NextRequest(url(token), {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
      })
    );
    expect(response.status).toBe(200);
    expect((await subscriber()).status).toBe('unsubscribed');
  });

  it('changes nothing on a GET, and neither does any other route here', async () => {
    await signUp();
    const { token } = await subscriber();
    await confirm(token);
    const response = unsubscribe.GET(new NextRequest(url(token)));
    expect(response.headers.get('location')).toBe(`https://www.avlgo.com/emails/manage?t=${token}`);
    expect((await subscriber()).status).toBe('confirmed');
    expect(await db.select().from(emailAlerts)).toHaveLength(1);
    expect(signup).not.toHaveProperty('GET');
    expect(manage).not.toHaveProperty('GET');
  });

  it('gives an unknown token the same answer', async () => {
    const response = await unsubscribe.POST(new NextRequest(url('x'), { method: 'POST' }));
    expect(response.status).toBe(200);
  });
});

it('logs neither the address nor the token when the database fails', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  await db.execute(sql`ALTER TABLE email_subscribers RENAME COLUMN status TO status_gone`);
  try {
    expect((await signUp()).status).toBe(500);
    const token = 'T'.repeat(43);
    expect((await act(token, 'stop')).status).toBe(500);
    const { inspect } = await import('node:util');
    const text = inspect(logged.mock.calls, { depth: 10 });
    expect(logged).toHaveBeenCalledTimes(2);
    expect(text).not.toContain('pat@example.com');
    expect(text).not.toContain(token);
  } finally {
    await db.execute(sql`ALTER TABLE email_subscribers RENAME COLUMN status_gone TO status`);
    logged.mockRestore();
  }
});
