/**
 * Who gets email alerts and what each person asked for: signing up, confirming, changing and
 * stopping. No account anywhere: a person is an address, and the private token in their emails is
 * what lets them change things.
 */

import { createHmac, randomBytes } from 'node:crypto';
import { isDeepStrictEqual as isEqual } from 'node:util';
import {
  and,
  asc,
  count,
  countDistinct,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  sql,
} from 'drizzle-orm';
import { emailOffer, env } from '@/lib/config/env';
import { db } from '@/lib/db';
import { emailAlerts, emailSubscribers } from '@/lib/db/schema';
import { liftSuppression, sendOnStream, type SendOutcome } from '@/lib/notifications/postmark';
import { getDateStringEastern } from '@/lib/utils/timezone';
import {
  describeRequest,
  MAX_ALERTS,
  type AlertFrequency,
  type AlertKind,
  type AlertRequest,
  type SignupPlace,
} from './filters';
import { confirmationEmail, type Email } from './templates';

const MAX_CONFIRMATIONS_A_DAY = 3;
const MAX_SIGNUPS_AN_HOUR = 10;

type SendConfirmation = (to: string, email: Email) => Promise<SendOutcome>;

// Account mail, so it stays on the transactional stream: it answers what someone just did
const sendConfirmation: SendConfirmation = (to, email) =>
  sendOnStream({ to, ...email, stream: 'outbound' });

/** The address lower-cased, or null when it isn't a single plain one. */
export function cleanEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  // No commas, quotes or brackets: Postmark's To field would read those as several recipients
  return email.length <= 254 && /^[^\s@,;:<>"()[\]\\]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email)
    ? email
    : null;
}

export function isToken(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[\w-]{43}$/.test(raw);
}

function hashIp(ip: string): string {
  return createHmac('sha256', env.CRON_SECRET ?? 'local')
    .update(ip)
    .digest('hex');
}

/**
 * `check-email`: a confirmation is on its way, or this address has had its three today. The answer
 * is the same whether or not the address was already signed up. `added`: this browser had already
 * confirmed the address, so nothing needs confirming.
 */
export type SignupResult = 'check-email' | 'added' | 'full' | 'too-many' | 'not-sent';

type Wanted = Pick<AlertRequest, 'kind' | 'filters'>;
const isSame = (a: Wanted, b: Wanted) => a.kind === b.kind && isEqual(a.filters, b.filters);

export async function signUp(
  input: {
    email: string;
    requests: AlertRequest[];
    place: SignupPlace;
    ip: string;
    /** The private token this browser kept from an earlier confirmation */
    token?: string;
  },
  send: SendConfirmation = sendConfirmation
): Promise<SignupResult> {
  const ipHash = hashIp(input.ip);
  const requests = input.requests.filter(
    (request, i, all) => all.findIndex((other) => isSame(other, request)) === i
  );

  const saved = await db.transaction(async (tx) => {
    // One sign-up at a time per connection, so a burst can't slip past the count
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${ipHash}, 0))`);
    const [known] = input.token
      ? await tx
          .select({ id: emailSubscribers.id })
          .from(emailSubscribers)
          .where(
            and(
              eq(emailSubscribers.token, input.token),
              eq(emailSubscribers.email, input.email),
              eq(emailSubscribers.status, 'confirmed')
            )
          )
      : [];
    if (!known) {
      const [recent] = await tx
        // One sign-up can add several alerts, all with one time
        .select({ signups: countDistinct(emailAlerts.createdAt) })
        .from(emailAlerts)
        .where(
          and(
            eq(emailAlerts.ipHash, ipHash),
            gt(emailAlerts.createdAt, new Date(Date.now() - 60 * 60 * 1000))
          )
        );
      if (recent.signups >= MAX_SIGNUPS_AN_HOUR) return 'too-many' as const;
    }

    const [person] = await tx
      .insert(emailSubscribers)
      .values({
        email: input.email,
        token: randomBytes(32).toString('base64url'),
        signedUpOn: input.place,
      })
      // Changes nothing, but returns the row that is there and locks it until we're done
      .onConflictDoUpdate({
        target: emailSubscribers.email,
        set: { email: sql`excluded.email` },
      })
      .returning();
    // Read with the row locked, so everything the email below lists was asked for by then
    const now = new Date();
    const today = getDateStringEastern(now);
    // Not when the address was deleted or stopped since the look-up above
    const isOwner = known?.id === person.id && person.status === 'confirmed';

    // Someone else may have typed this address in, so what its owner has turned on stays as it is
    // and only takes up room; alerts nobody confirmed give way to newer ones. While the person is
    // stopped nothing is on, and everything is asked for afresh
    const on =
      person.status === 'confirmed'
        ? await tx
            .select()
            .from(emailAlerts)
            .where(and(eq(emailAlerts.subscriberId, person.id), isNotNull(emailAlerts.confirmedAt)))
        : [];
    const room = Math.max(0, MAX_ALERTS - on.length);
    const wanted: AlertRequest[] = [];
    for (const request of requests) {
      const same = on.find((alert) => isSame(alert as Wanted, request));
      if (!same) wanted.push(request);
      else if (isOwner && same.frequency !== request.frequency) {
        await tx
          .update(emailAlerts)
          .set({ frequency: request.frequency })
          .where(eq(emailAlerts.id, same.id));
      }
    }
    const added = wanted.slice(0, room);
    if (added.length > 0) {
      await tx
        .insert(emailAlerts)
        .values(
          added.map((request) => ({
            subscriberId: person.id,
            kind: request.kind,
            filters: request.filters,
            label: describeRequest(request),
            frequency: request.frequency,
            ipHash,
            createdAt: now,
            confirmedAt: isOwner ? now : null,
          }))
        )
        // Asked for before and never confirmed, or stopped since: ask again
        .onConflictDoUpdate({
          target: [emailAlerts.subscriberId, emailAlerts.kind, emailAlerts.filters],
          set: {
            frequency: sql`excluded.frequency`,
            ipHash: sql`excluded.ip_hash`,
            createdAt: sql`excluded.created_at`,
            confirmedAt: sql`excluded.confirmed_at`,
          },
        });
    }

    const waiting = await tx
      .select({ id: emailAlerts.id, label: emailAlerts.label })
      .from(emailAlerts)
      .where(and(eq(emailAlerts.subscriberId, person.id), isNull(emailAlerts.confirmedAt)))
      .orderBy(asc(emailAlerts.createdAt));
    const surplus = waiting.splice(0, Math.max(0, waiting.length - room));
    if (surplus.length > 0) {
      await tx.delete(emailAlerts).where(
        inArray(
          emailAlerts.id,
          surplus.map((alert) => alert.id)
        )
      );
    }

    const full = added.length < wanted.length;
    if (isOwner) return full ? ('full' as const) : ('added' as const);

    const sentToday = person.confirmSentOn === today ? person.confirmSends : 0;
    if (sentToday >= MAX_CONFIRMATIONS_A_DAY) return 'check-email' as const;
    await tx
      .update(emailSubscribers)
      .set({ confirmSentOn: today, confirmSends: sentToday + 1 })
      .where(eq(emailSubscribers.id, person.id));
    return { token: person.token, at: now, waiting: waiting.map((alert) => alert.label), full };
  });

  if (typeof saved === 'string') return saved;
  const outcome = await send(input.email, confirmationEmail(saved));
  // An address Postmark won't deliver to gets the usual answer, or it could be used to test one
  return outcome === 'sent' || outcome === 'inactive' ? 'check-email' : 'not-sent';
}

/** What a person sees on their own page. */
export interface ManageView {
  email: string;
  status: 'pending' | 'confirmed' | 'unsubscribed' | 'bounced';
  alerts: {
    id: string;
    kind: AlertKind;
    label: string;
    frequency: AlertFrequency;
    waiting: boolean; // Not confirmed yet
    askedAt: number;
  }[];
}

export async function loadManageView(token: string): Promise<ManageView | null> {
  const [person] = await db
    .select()
    .from(emailSubscribers)
    .where(eq(emailSubscribers.token, token));
  if (!person) return null;
  const alerts = await db
    .select()
    .from(emailAlerts)
    .where(eq(emailAlerts.subscriberId, person.id))
    .orderBy(asc(emailAlerts.createdAt), asc(emailAlerts.label));
  return {
    email: person.email,
    status: person.status as ManageView['status'],
    alerts: alerts.map((alert) => ({
      id: alert.id,
      kind: alert.kind as AlertKind,
      label: alert.label,
      frequency: alert.frequency as AlertFrequency,
      waiting: alert.confirmedAt === null,
      askedAt: alert.createdAt.getTime(),
    })),
  };
}

/**
 * Turn on what was asked for up to `until`: when the confirmation email was written, so its link
 * never turns on something it didn't list. Does nothing when none of that is waiting, so an old
 * link can't restart emails someone stopped.
 */
export async function confirmAlerts(
  token: string,
  until: Date,
  lift = liftSuppression
): Promise<void> {
  const restarted = await db.transaction(async (tx) => {
    const [person] = await tx
      .select()
      .from(emailSubscribers)
      .where(eq(emailSubscribers.token, token))
      .for('update');
    if (!person) return null;
    const mine = eq(emailAlerts.subscriberId, person.id);
    const listed = and(mine, isNull(emailAlerts.confirmedAt), lte(emailAlerts.createdAt, until));
    const [waiting] = await tx.select({ alerts: count() }).from(emailAlerts).where(listed);
    if (waiting.alerts === 0) return null;

    // Their emails had stopped, so only what they have just asked for comes back
    const stopped = person.status === 'unsubscribed' || person.status === 'bounced';
    if (stopped) {
      await tx.delete(emailAlerts).where(and(mine, isNotNull(emailAlerts.confirmedAt)));
    }
    const now = new Date();
    await tx.update(emailAlerts).set({ confirmedAt: now }).where(listed);
    await tx
      .update(emailSubscribers)
      .set({ status: 'confirmed', confirmedAt: person.confirmedAt ?? now, unsubscribedAt: null })
      .where(eq(emailSubscribers.id, person.id));
    return stopped ? person.email : null;
  });
  await liftFor(restarted, lift);
}

/** Start again from the manage page, with the same alerts. */
export async function resumeAlerts(token: string, lift = liftSuppression): Promise<void> {
  const restarted = await db.transaction(async (tx) => {
    const [person] = await tx
      .update(emailSubscribers)
      .set({ status: 'confirmed', unsubscribedAt: null })
      .where(
        and(
          eq(emailSubscribers.token, token),
          inArray(emailSubscribers.status, ['unsubscribed', 'bounced'])
        )
      )
      .returning();
    if (!person) return null;
    // Only what is listed from now on is new, not everything they missed
    await tx
      .update(emailAlerts)
      .set({ createdAt: new Date() })
      .where(and(eq(emailAlerts.subscriberId, person.id), isNotNull(emailAlerts.confirmedAt)));
    return person.email;
  });
  await liftFor(restarted, lift);
}

async function liftFor(email: string | null, lift: typeof liftSuppression) {
  if (email && emailOffer().alerts) await lift(env.POSTMARK_BROADCAST_STREAM!, email);
}

/**
 * Stop everything. What was on is kept, unsent, in case it was a mistake; what was never confirmed
 * goes, so an old confirmation link has nothing left to turn on.
 */
export async function stopAll(token: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [person] = await tx
      .update(emailSubscribers)
      .set({ status: 'unsubscribed', unsubscribedAt: new Date() })
      .where(eq(emailSubscribers.token, token))
      .returning({ id: emailSubscribers.id });
    if (!person) return;
    await tx
      .delete(emailAlerts)
      .where(and(eq(emailAlerts.subscriberId, person.id), isNull(emailAlerts.confirmedAt)));
  });
}

/** Delete the address and everything kept about it. */
export async function deleteAddress(token: string): Promise<void> {
  await db.delete(emailSubscribers).where(eq(emailSubscribers.token, token));
}

/** One of this person's own alerts. */
function ownAlert(token: string, alertId: string) {
  return and(
    eq(emailAlerts.id, alertId),
    inArray(
      emailAlerts.subscriberId,
      db
        .select({ id: emailSubscribers.id })
        .from(emailSubscribers)
        .where(eq(emailSubscribers.token, token))
    )
  );
}

export async function setFrequency(
  token: string,
  alertId: string,
  frequency: AlertFrequency
): Promise<void> {
  await db
    .update(emailAlerts)
    .set({ frequency })
    // The Thursday email and the Top 30 only come weekly
    .where(and(ownAlert(token, alertId), eq(emailAlerts.kind, 'search')));
}

export async function removeAlert(token: string, alertId: string): Promise<void> {
  await db.delete(emailAlerts).where(ownAlert(token, alertId));
}
