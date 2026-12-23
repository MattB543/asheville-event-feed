import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { emailAlerts, emailSubscribers } from '@/lib/db/schema';
import type { SendOutcome } from '@/lib/notifications/postmark';
import type { AlertRequest } from './filters';
import {
  cleanEmail,
  confirmAlerts,
  deleteAddress,
  loadManageView,
  removeAlert,
  resumeAlerts,
  setFrequency,
  signUp,
  stopAll,
} from './subscribers';
import type { Email } from './templates';

const TRIVIA: AlertRequest = {
  kind: 'search',
  filters: { tagsInclude: ['Trivia'] },
  frequency: 'weekly',
};
const EAGLE: AlertRequest = {
  kind: 'search',
  filters: { venue: 'The Grey Eagle' },
  frequency: 'daily',
};
const word = (search: string): AlertRequest => ({
  kind: 'search',
  filters: { search },
  frequency: 'daily',
});

const send = vi.fn<(to: string, email: Email) => Promise<SendOutcome>>();
const lift = vi.fn<(stream: string, email: string) => Promise<void>>();

const join = (
  requests: AlertRequest[],
  {
    email = 'pat@example.com',
    ip = '10.0.0.1',
    token,
  }: { email?: string; ip?: string; token?: string } = {}
) => signUp({ email, requests, place: 'feed', ip, token }, send);

async function person(email = 'pat@example.com') {
  const [row] = await db.select().from(emailSubscribers).where(eq(emailSubscribers.email, email));
  return row;
}
/** Every alert's label, with a star on the ones that are on. */
async function alerts(email = 'pat@example.com') {
  const view = await loadManageView((await person(email)).token);
  return view!.alerts.map((alert) => `${alert.waiting ? '' : '*'}${alert.label}`).sort();
}

beforeEach(async () => {
  process.env.POSTMARK_API_KEY = 'test-key';
  process.env.POSTMARK_FROM_EMAIL = 'hello@example.com';
  process.env.POSTMARK_BROADCAST_STREAM = 'alerts';
  send.mockReset().mockResolvedValue('sent');
  lift.mockReset().mockResolvedValue();
  await db.execute(sql`TRUNCATE email_subscribers CASCADE`);
});

describe('cleanEmail', () => {
  it('takes one plain address, lower-cased', () => {
    expect(cleanEmail(' Pat@Example.COM ')).toBe('pat@example.com');
    expect(cleanEmail("pat.o'brien+avl@mail.example.co.uk")).toBe(
      "pat.o'brien+avl@mail.example.co.uk"
    );
    for (const bad of [
      'pat',
      'pat@example',
      'a@example.com,b@example.com',
      'a@example.com;b@example.com',
      'Pat <pat@example.com>',
      'pat@example.com\nBcc: x@example.com',
      'a@b@example.com',
      `${'x'.repeat(250)}@example.com`,
      null,
      ['pat@example.com'],
    ]) {
      expect(cleanEmail(bad), String(bad)).toBeNull();
    }
  });
});

describe('signing up', () => {
  it('turns nothing on until the owner confirms', async () => {
    expect(await join([TRIVIA, EAGLE])).toBe('check-email');
    const { status, token } = await person();
    expect(status).toBe('pending');
    expect(await alerts()).toEqual(['Anything at The Grey Eagle', 'Trivia']);

    const [to, email] = send.mock.calls[0];
    expect(to).toBe('pat@example.com');
    expect(email.textBody).toContain('- Trivia');
    expect(email.textBody).toContain(`/emails/manage?t=${token}&confirm=1`);
    expect(`${email.htmlBody}${email.textBody}`).not.toContain('pat@example.com');

    await confirmAlerts(token, lift);
    expect((await person()).status).toBe('confirmed');
    expect(await alerts()).toEqual(['*Anything at The Grey Eagle', '*Trivia']);
    expect(lift).not.toHaveBeenCalled();
  });

  it('answers the same for an address that is already signed up, and changes nothing on it', async () => {
    await join([TRIVIA]);
    await confirmAlerts((await person()).token, lift);
    // Someone else types the same address in, asking for another alert and a different frequency
    expect(await join([{ ...TRIVIA, frequency: 'daily' }, word('jazz')], { ip: '10.0.0.2' })).toBe(
      'check-email'
    );
    expect(await alerts()).toEqual(['*Trivia', 'Events matching “jazz”']);
    const view = await loadManageView((await person()).token);
    expect(view!.alerts.find((alert) => alert.label === 'Trivia')!.frequency).toBe('weekly');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('says so in the email when they already get it', async () => {
    await join([TRIVIA]);
    await confirmAlerts((await person()).token, lift);
    expect(await join([TRIVIA])).toBe('check-email');
    expect(send.mock.calls[1][1].subject).toBe('You’re already signed up');
    expect(send.mock.calls[1][1].htmlBody).not.toContain('confirm=1');
  });

  it('adds at once from the browser that confirmed the address, and only that one', async () => {
    await join([TRIVIA]);
    const { token } = await person();
    // The token alone does nothing before it's confirmed
    expect(await join([word('jazz')], { token })).toBe('check-email');
    await confirmAlerts(token, lift);
    expect(await join([EAGLE, { ...TRIVIA, frequency: 'daily' }], { token })).toBe('added');
    expect(await alerts()).toEqual([
      '*Anything at The Grey Eagle',
      '*Events matching “jazz”',
      '*Trivia',
    ]);
    const view = await loadManageView(token);
    expect(view!.alerts.every((alert) => alert.frequency === 'daily')).toBe(true);
    // With someone else's address it's just another sign-up
    expect(await join([EAGLE], { token, email: 'sam@example.com' })).toBe('check-email');
    expect(await alerts('sam@example.com')).toEqual(['Anything at The Grey Eagle']);
  });

  it('gives the usual answer when the address can’t get mail, and says so when Postmark is down', async () => {
    send.mockResolvedValueOnce('inactive');
    expect(await join([TRIVIA])).toBe('check-email');
    send.mockResolvedValueOnce('unknown');
    expect(await join([TRIVIA])).toBe('not-sent');
  });
});

describe('limits', () => {
  it('sends three confirmation emails per address a day', async () => {
    for (let i = 0; i < 5; i++) {
      expect(await join([word(`word ${i}`)], { ip: `10.0.1.${i}` })).toBe('check-email');
    }
    expect(send).toHaveBeenCalledTimes(3);
    // Yesterday's don't count
    await db.update(emailSubscribers).set({ confirmSentOn: '2026-01-01' });
    await join([word('again')], { ip: '10.0.1.9' });
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('allows ten sign-ups an hour per connection, even all at once', async () => {
    const results = await Promise.all(
      Array.from({ length: 14 }, (_, i) =>
        join([TRIVIA, EAGLE], { email: `person${i}@example.com`, ip: '10.0.2.1' })
      )
    );
    expect(results.filter((result) => result === 'check-email')).toHaveLength(10);
    expect(results.filter((result) => result === 'too-many')).toHaveLength(4);
    expect(await join([TRIVIA], { email: 'other@example.com', ip: '10.0.2.2' })).toBe(
      'check-email'
    );
    // The connection is stored as a keyed hash, never as it is
    const [row] = await db.select().from(emailAlerts).limit(1);
    expect(row.ipHash).toMatch(/^[0-9a-f]{64}$/);

    await db.update(emailAlerts).set({ createdAt: new Date(Date.now() - 61 * 60 * 1000) });
    expect(await join([TRIVIA], { email: 'later@example.com', ip: '10.0.2.1' })).toBe(
      'check-email'
    );
  });

  it('keeps twenty alerts per address, newest first among the unconfirmed', async () => {
    await join(Array.from({ length: 18 }, (_, i) => word(`first ${i}`)));
    const { token } = await person();
    await confirmAlerts(token, lift);
    // A stranger can't push out what the owner turned on
    await join([word('second a'), word('second b')], { ip: '10.0.3.1' });
    await join([word('third')], { ip: '10.0.3.2' });
    const labels = await alerts();
    expect(labels).toHaveLength(20);
    expect(labels.filter((label) => label.startsWith('*'))).toHaveLength(18);
    expect(labels).toContain('Events matching “third”');

    await confirmAlerts(token, lift);
    expect(await join([word('one more')], { token })).toBe('full');
    expect(await alerts()).toHaveLength(20);
  });
});

describe('managing', () => {
  const start = async (...requests: AlertRequest[]) => {
    await join(requests);
    const { token } = await person();
    await confirmAlerts(token, lift);
    return token;
  };

  it('changes and removes only your own alerts', async () => {
    const token = await start(TRIVIA, EAGLE);
    await join([TRIVIA], { email: 'sam@example.com' });
    const sam = await person('sam@example.com');
    const mine = (await loadManageView(token))!.alerts;
    const trivia = mine.find((alert) => alert.label === 'Trivia')!;

    await setFrequency(sam.token, trivia.id, 'daily');
    await removeAlert(sam.token, trivia.id);
    expect((await loadManageView(token))!.alerts).toEqual(mine);

    await setFrequency(token, trivia.id, 'daily');
    expect((await loadManageView(token))!.alerts.find(({ id }) => id === trivia.id)).toMatchObject({
      frequency: 'daily',
    });
    await removeAlert(token, trivia.id);
    expect(await alerts()).toEqual(['*Anything at The Grey Eagle']);
  });

  it('keeps the Top 30 weekly', async () => {
    const token = await start({ kind: 'top30', filters: {}, frequency: 'weekly' });
    const [alert] = (await loadManageView(token))!.alerts;
    await setFrequency(token, alert.id, 'daily');
    expect((await loadManageView(token))!.alerts[0].frequency).toBe('weekly');
  });

  it('stops everything, and an old confirmation link can’t start it again', async () => {
    const token = await start(TRIVIA);
    await join([EAGLE]); // Asked for, not confirmed
    await stopAll(token);
    expect((await person()).status).toBe('unsubscribed');
    await confirmAlerts(token, lift);
    expect((await person()).status).toBe('unsubscribed');
    expect(await alerts()).toEqual(['*Trivia']);
  });

  it('can be undone, counting only what is listed from then on', async () => {
    const token = await start(TRIVIA);
    await db.update(emailAlerts).set({ createdAt: new Date('2026-01-01T00:00:00Z') });
    await stopAll(token);
    await resumeAlerts(token, lift);
    expect((await person()).status).toBe('confirmed');
    const [alert] = await db.select().from(emailAlerts);
    expect(Date.now() - alert.createdAt.getTime()).toBeLessThan(60_000);
    // Postmark keeps its own list of people who stopped
    expect(lift).toHaveBeenCalledExactlyOnceWith('alerts', 'pat@example.com');
  });

  it('starts over with only the new alert when they sign up again after stopping', async () => {
    const token = await start(TRIVIA);
    await stopAll(token);
    expect(await join([EAGLE])).toBe('check-email');
    expect((await person()).status).toBe('unsubscribed');
    await confirmAlerts(token, lift);
    expect(await alerts()).toEqual(['*Anything at The Grey Eagle']);
    expect(lift).toHaveBeenCalledOnce();
  });

  it('asks again for the same alert after stopping', async () => {
    const token = await start(TRIVIA);
    await stopAll(token);
    await join([TRIVIA]);
    expect(send.mock.calls[1][1].htmlBody).toContain('confirm=1');
    await confirmAlerts(token, lift);
    expect((await person()).status).toBe('confirmed');
    expect(await alerts()).toEqual(['*Trivia']);
  });

  it('deletes the address and everything with it', async () => {
    const token = await start(TRIVIA);
    await deleteAddress(token);
    expect(await loadManageView(token)).toBeNull();
    expect(await db.select().from(emailSubscribers)).toEqual([]);
    expect(await db.select().from(emailAlerts)).toEqual([]);
  });
});
