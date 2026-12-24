import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { emailAlerts, emailSignups, emailSubscribers } from '@/lib/db/schema';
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
const lift = vi.fn<(stream: string, email: string) => Promise<boolean>>();

const join = (
  requests: AlertRequest[],
  {
    email = 'pat@example.com',
    ip = '10.0.0.1',
    token,
  }: { email?: string; ip?: string; token?: string } = {}
) => signUp({ email, requests, place: 'feed', ip, token }, send);

const confirm = (token: string, until = new Date()) => confirmAlerts(token, until, lift);
/** The time in the link of the latest confirmation email. */
const linkTime = () => new Date(Number(/&confirm=(\d+)/.exec(send.mock.lastCall![1].textBody)![1]));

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
  process.env.EMAIL_POSTAL_ADDRESS = '1 Example St, Asheville, NC';
  send.mockReset().mockResolvedValue('sent');
  lift.mockReset().mockResolvedValue(true);
  await db.execute(sql`TRUNCATE email_subscribers, email_signups CASCADE`);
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
    expect(email.textBody).toContain(`/emails/manage?t=${token}&confirm=${linkTime().getTime()}`);
    // Someone else may have typed the address in, so it repeats nothing they wrote
    const whole = `${email.subject}${email.htmlBody}${email.textBody}`;
    expect(whole).toContain('You asked AVL GO for 2 email alerts');
    expect(whole).not.toMatch(/Trivia|Grey Eagle|pat@example\.com/);

    await confirm(token);
    expect((await person()).status).toBe('confirmed');
    expect(await alerts()).toEqual(['*Anything at The Grey Eagle', '*Trivia']);
    expect(lift).not.toHaveBeenCalled();
  });

  it('turns on only what was asked for when that email was sent', async () => {
    await join([TRIVIA, EAGLE]);
    const first = linkTime();
    await new Promise((resolve) => setTimeout(resolve, 5));
    // Someone else types the address in: one more alert, and another frequency for one of them
    await join([word('jazz'), { ...TRIVIA, frequency: 'daily' }], { ip: '10.0.0.2' });
    const second = linkTime();
    const { token } = await person();

    await confirm(token, first);
    expect(await alerts()).toEqual([
      '*Anything at The Grey Eagle',
      'Events matching “jazz”',
      'Trivia',
    ]);
    await confirm(token, second);
    expect((await alerts()).every((label) => label.startsWith('*'))).toBe(true);
  });

  it('treats the same alert asked for twice at once as one, known address or not', async () => {
    expect(await join([TRIVIA, TRIVIA])).toBe('check-email');
    await confirm((await person()).token);
    expect(await join([TRIVIA, TRIVIA])).toBe('check-email');
    expect(await alerts()).toEqual(['*Trivia']);
  });

  it('confirms nothing by itself when the address is deleted while its browser adds one', async () => {
    await join([TRIVIA]);
    const { token } = await person();
    await confirm(token);
    let joining: ReturnType<typeof join> | undefined;
    await db.transaction(async (tx) => {
      await tx.delete(emailSubscribers).where(eq(emailSubscribers.token, token));
      // Waits for the deletion, then finds nobody it belongs to
      joining = join([EAGLE], { token });
      await vi.waitFor(async () => {
        const waiting = await tx.execute(sql`SELECT 1 FROM pg_locks WHERE NOT granted`);
        expect(waiting).toHaveLength(1);
      }, 5000);
    });
    expect(await joining).toBe('check-email');
    expect((await person()).status).toBe('pending');
    expect(await alerts()).toEqual(['Anything at The Grey Eagle']);
  });

  it('answers the same for an address that is already signed up, and changes nothing on it', async () => {
    await join([TRIVIA]);
    await confirm((await person()).token);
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
    await confirm((await person()).token);
    expect(await join([TRIVIA])).toBe('check-email');
    expect(send.mock.calls[1][1].subject).toBe('You’re already signed up');
    expect(send.mock.calls[1][1].htmlBody).not.toContain('confirm=');
  });

  it('adds at once from the browser that confirmed the address, and only that one', async () => {
    await join([TRIVIA]);
    const { token } = await person();
    // The token alone does nothing before it's confirmed
    expect(await join([word('jazz')], { token })).toBe('check-email');
    await confirm(token);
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
  it('sends three confirmation emails a day per mailbox, however its address is written', async () => {
    const written = [
      'pat.lee@gmail.com',
      'patlee+avl@gmail.com',
      'p.a.t.lee+x@googlemail.com',
      'patlee@gmail.com',
      'patlee+more@gmail.com',
    ];
    for (const [i, email] of written.entries()) {
      expect(await join([TRIVIA], { email, ip: `10.0.1.${i}` })).toBe('check-email');
    }
    expect(send.mock.calls.map(([to]) => to)).toEqual(written.slice(0, 3));
    // Yesterday's don't count
    await db.update(emailSignups).set({ createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) });
    await join([TRIVIA], { email: 'patlee@gmail.com', ip: '10.0.1.9' });
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('reads dots as part of the name everywhere but Gmail', async () => {
    const names = ['pat.lee', 'patlee', 'p.atlee', 'pa.tlee'];
    for (const name of names) await join([TRIVIA], { email: `${name}@example.com` });
    expect(send).toHaveBeenCalledTimes(4);
    // A +tag is the same mailbox there too
    for (const tag of ['a', 'b', 'c']) await join([TRIVIA], { email: `patlee+${tag}@example.com` });
    expect(send).toHaveBeenCalledTimes(6);
  });

  it('keeps the links already sent working once that limit is reached', async () => {
    await join([TRIVIA]);
    const first = linkTime();
    await join([word('jazz')], { ip: '10.0.1.1' });
    await join([word('banjo')], { ip: '10.0.1.2' });
    // A fourth, for the same alert, would otherwise make it newer than the first link
    await join([{ ...TRIVIA, frequency: 'daily' }, EAGLE], { ip: '10.0.1.3' });
    expect(send).toHaveBeenCalledTimes(3);
    await confirm((await person()).token, first);
    expect(await alerts()).toEqual([
      '*Trivia',
      'Events matching “banjo”',
      'Events matching “jazz”',
    ]);
  });

  it('refuses at the same point whoever the address belongs to', async () => {
    await join([TRIVIA]);
    const { token } = await person();
    await confirm(token);
    const answers = async (ip: string, email: string, own?: string) => {
      const given: string[] = [];
      for (let i = 0; i < 12; i++) given.push(await join([TRIVIA], { ip, email, token: own }));
      return given;
    };
    const known = await answers('10.0.4.1', 'pat@example.com');
    expect(await answers('10.0.4.2', 'nobody@example.com')).toEqual(known);
    expect(known.indexOf('too-many')).toBe(10);
    // Their own browser is counted too
    expect((await answers('10.0.4.3', 'pat@example.com', token)).indexOf('too-many')).toBe(10);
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
    // The connection and the mailbox are stored as keyed hashes, never as they are
    const [row] = await db.select().from(emailSignups).limit(1);
    expect(row.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.mailboxHash).toMatch(/^[0-9a-f]{64}$/);

    await db.update(emailSignups).set({ createdAt: new Date(Date.now() - 61 * 60 * 1000) });
    expect(await join([TRIVIA], { email: 'later@example.com', ip: '10.0.2.1' })).toBe(
      'check-email'
    );
  });

  it('keeps twenty alerts per address, newest first among the unconfirmed', async () => {
    await join(Array.from({ length: 18 }, (_, i) => word(`first ${i}`)));
    const { token } = await person();
    await confirm(token);
    // A stranger can't push out what the owner turned on
    await join([word('second a'), word('second b')], { ip: '10.0.3.1' });
    await join([word('third')], { ip: '10.0.3.2' });
    const labels = await alerts();
    expect(labels).toHaveLength(20);
    expect(labels.filter((label) => label.startsWith('*'))).toHaveLength(18);
    expect(labels).toContain('Events matching “third”');

    await confirm(token);
    expect(await join([word('one more')], { token })).toBe('full');
    expect(await alerts()).toHaveLength(20);
  });
});

describe('managing', () => {
  const start = async (...requests: AlertRequest[]) => {
    await join(requests);
    const { token } = await person();
    await confirm(token);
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
    await confirm(token);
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

  it('says when Postmark still refuses the address', async () => {
    const token = await start(TRIVIA);
    await stopAll(token);
    lift.mockResolvedValueOnce(false);
    expect(await resumeAlerts(token, lift)).toBe(false);
    await stopAll(token);
    expect(await resumeAlerts(token, lift)).toBe(true);
    await stopAll(token);
    await join([EAGLE]);
    lift.mockResolvedValueOnce(false);
    expect(await confirm(token)).toBe(false);
  });

  it('starts over with only the new alert when they sign up again after stopping', async () => {
    const token = await start(TRIVIA);
    await stopAll(token);
    expect(await join([EAGLE])).toBe('check-email');
    expect((await person()).status).toBe('unsubscribed');
    await confirm(token);
    expect(await alerts()).toEqual(['*Anything at The Grey Eagle']);
    expect(lift).toHaveBeenCalledOnce();
  });

  it('asks again for the same alert after stopping', async () => {
    const token = await start(TRIVIA);
    await stopAll(token);
    await join([TRIVIA]);
    expect(send.mock.calls[1][1].htmlBody).toContain('confirm=');
    await confirm(token);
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
