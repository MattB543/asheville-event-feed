/**
 * The daily send (/api/cron/email-alerts): works out what is new for each person and sends it as
 * one email. Daily alerts go out every day; on Thursdays the weekly ones, the Thursday email and
 * the Top 30 join them.
 *
 * Nobody gets two emails for one day, and no event goes out twice for one alert, even if two runs
 * overlap or one dies halfway: a person's day and the events are written down together, in one
 * transaction, before the email is sent. A run that dies in between costs that person one email.
 */

import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { matchesDefaultFilter } from '@/lib/config/defaultFilters';
import { emailOffer, env } from '@/lib/config/env';
import { SUMMER_CAMP_TAG } from '@/lib/config/tagCategories';
import { db } from '@/lib/db';
import { listedEventConditions, queryTop30CategoryEvents } from '@/lib/db/queries/events';
import { emailAlertEvents, emailAlerts, emailSubscribers, events } from '@/lib/db/schema';
import { sendOnStream, type SendOutcome } from '@/lib/notifications/postmark';
import { withoutQueryValues } from '@/lib/posthog/server';
import { computeDateFilterBounds } from '@/lib/utils/dateFilters';
import { mergeTop30CategoryEvents } from '@/lib/utils/top30Ranking';
import {
  formatDateEastern,
  getDateStringEastern,
  getStartOfTodayEastern,
} from '@/lib/utils/timezone';
import { feedPath } from './filters';
import {
  indexByTitle,
  newEventsForAlert,
  SERIES_DAYS,
  type AlertEvent,
  type NewEvent,
} from './match';
import type { ThursdayPick } from './picks';
import { digestEmail, type AlertSection, type Email, type EmailEvent } from './templates';
import { loadThursdayIssue } from './thursday';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_EVENTS_PER_ALERT = 10;
const TOP30_SIZE = 30;
const AT_ONCE = 5;
// This many refusals in a row is a wrong key or stream, not five bad addresses
const MAX_REFUSED_IN_A_ROW = 5;
const UNCONFIRMED_DAYS = 14;

export type SendAlerts = (to: string, email: Email, token: string) => Promise<SendOutcome>;

/**
 * On the Broadcast stream, with one-tap unsubscribe in the mail app itself (RFC 8058): it POSTs to
 * the address in List-Unsubscribe, without a page or a sign-in.
 */
export const sendBroadcast: SendAlerts = (to, email, token) =>
  sendOnStream({
    to,
    ...email,
    stream: env.POSTMARK_BROADCAST_STREAM!,
    headers: {
      'List-Unsubscribe': `<${env.NEXT_PUBLIC_APP_URL}/api/emails/unsubscribe?t=${token}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });

export interface EmailRun {
  due: number;
  sent: number;
  nothingNew: number;
  /** Postmark no longer delivers to the address; marked, and not tried again */
  inactive: number;
  /** Not sent and put back, so the next run tries again */
  refused: number;
  /** May have gone out, so not tried again today */
  unknown: number;
  /** Stopped, changed something or got their email from another run while this one was working */
  skipped: number;
  leftOver: number;
  problem?: string;
}

type Alert = typeof emailAlerts.$inferSelect;

interface Person {
  id: string;
  email: string;
  token: string;
  lastSentOn: string | null;
  alerts: Alert[];
}

/** What a run sends to everyone alike, loaded once. */
interface Shared {
  now: Date;
  events: AlertEvent[];
  listedByTitle: ReturnType<typeof indexByTitle>;
  bounds: ReturnType<typeof computeDateFilterBounds>;
  sent: Map<string, Set<string>>;
  thursday: ThursdayPick[];
  top30: EmailEvent[];
}

export async function sendDueEmails({
  now = new Date(),
  send = sendBroadcast,
  budgetMs = 240_000,
}: { now?: Date; send?: SendAlerts; budgetMs?: number } = {}): Promise<EmailRun> {
  const run: EmailRun = {
    due: 0,
    sent: 0,
    nothingNew: 0,
    inactive: 0,
    refused: 0,
    unknown: 0,
    skipped: 0,
    leftOver: 0,
  };
  if (!emailOffer().alerts) return run;

  const deadline = Date.now() + budgetMs;
  const today = getDateStringEastern(now);
  await tidy(now);
  const people = await loadDue(today, formatDateEastern(now, { weekday: 'short' }) === 'Thu');
  run.due = people.length;
  if (people.length === 0) return run;
  const shared = await loadShared(people, now, today);

  let refusedInARow = 0;
  for (let i = 0; i < people.length; i += AT_ONCE) {
    if (Date.now() > deadline || refusedInARow >= MAX_REFUSED_IN_A_ROW) {
      run.leftOver = people.length - i;
      break;
    }
    const results = await Promise.all(
      people.slice(i, i + AT_ONCE).map((person) =>
        sendTo(person, shared, today, send).catch((error: unknown) => {
          // One person's trouble doesn't cost everyone after them their email
          console.error('[EmailAlerts] A send failed:', withoutQueryValues(error));
          return 'unknown' as const;
        })
      )
    );
    for (const result of results) {
      run[result]++;
      if (result === 'refused') refusedInARow++;
      else if (result === 'sent') refusedInARow = 0;
    }
  }
  if (refusedInARow >= MAX_REFUSED_IN_A_ROW) {
    run.problem = `Postmark refused ${refusedInARow} emails in a row`;
  } else if (run.leftOver > 0) {
    run.problem = 'Ran out of time';
  }
  return run;
}

/** Forget addresses nobody confirmed, and the connection each sign-up came from after a day. */
async function tidy(now: Date): Promise<void> {
  const unconfirmed = new Date(now.getTime() - UNCONFIRMED_DAYS * DAY_MS);
  await db
    .delete(emailAlerts)
    .where(and(isNull(emailAlerts.confirmedAt), lt(emailAlerts.createdAt, unconfirmed)));
  await db
    .delete(emailSubscribers)
    .where(
      and(
        eq(emailSubscribers.status, 'pending'),
        lt(emailSubscribers.createdAt, unconfirmed),
        sql`NOT EXISTS (SELECT 1 FROM ${emailAlerts} WHERE ${emailAlerts.subscriberId} = ${emailSubscribers.id})`
      )
    );
  await db
    .update(emailAlerts)
    .set({ ipHash: null })
    .where(
      and(
        isNotNull(emailAlerts.ipHash),
        lt(emailAlerts.createdAt, new Date(now.getTime() - DAY_MS))
      )
    );
}

/** Everyone with an alert that goes out today and no email yet today, longest-waiting first. */
async function loadDue(today: string, isThursday: boolean): Promise<Person[]> {
  const rows = await db
    .select({ person: emailSubscribers, alert: emailAlerts })
    .from(emailAlerts)
    .innerJoin(emailSubscribers, eq(emailSubscribers.id, emailAlerts.subscriberId))
    .where(
      and(
        eq(emailSubscribers.status, 'confirmed'),
        isNotNull(emailAlerts.confirmedAt),
        notSentOn(today),
        isThursday ? undefined : eq(emailAlerts.frequency, 'daily')
      )
    )
    .orderBy(
      sql`${emailSubscribers.lastSentOn} ASC NULLS FIRST`,
      asc(emailSubscribers.id),
      asc(emailAlerts.createdAt),
      asc(emailAlerts.id)
    );
  const people = new Map<string, Person>();
  for (const { person, alert } of rows) {
    if (alert.kind === 'thursday' && !emailOffer().thursday) continue;
    const known = people.get(person.id) ?? { ...person, alerts: [] };
    known.alerts.push(alert);
    people.set(person.id, known);
  }
  return [...people.values()];
}

const notSentOn = (today: string) =>
  or(isNull(emailSubscribers.lastSentOn), lt(emailSubscribers.lastSentOn, today));

async function loadShared(people: Person[], now: Date, today: string): Promise<Shared> {
  const alerts = people.flatMap((person) => person.alerts);
  const shared: Shared = {
    now,
    events: [],
    listedByTitle: new Map(),
    bounds: computeDateFilterBounds(),
    sent: new Map(),
    thursday: [],
    top30: [],
  };

  const searches = alerts.filter((alert) => alert.kind === 'search');
  if (searches.length > 0) {
    const since = new Date(Math.min(...searches.map((alert) => alert.createdAt.getTime())));
    const listed = {
      id: events.id,
      title: events.title,
      organizer: events.organizer,
      location: events.location,
      startDate: events.startDate,
      createdAt: events.createdAt,
    };
    // Every filter is applied in JS, by the feed's own rules, so one read serves every alert
    const rows = await db
      .select({
        ...listed,
        description: events.description,
        aiSummary: events.aiSummary,
        source: events.source,
        zip: events.zip,
        price: events.price,
        imageUrl: events.imageUrl,
        tags: events.tags,
        timeUnknown: events.timeUnknown,
        score: events.score,
      })
      .from(events)
      .where(
        and(
          // Camps too: an alert for the Summer Camp tag wants them, and others' filters drop them
          ...listedEventConditions(getStartOfTodayEastern(), [SUMMER_CAMP_TAG]),
          gt(events.createdAt, since)
        )
      );
    shared.events = rows.filter(
      (event) =>
        (event.timeUnknown || event.startDate > now) &&
        !matchesDefaultFilter(`${event.title} ${event.description ?? ''} ${event.organizer ?? ''}`)
    );
    // Hidden and removed rows count as listed too: a new row is often the second copy of one
    const recent = gte(events.startDate, new Date(now.getTime() - SERIES_DAYS * DAY_MS));
    shared.listedByTitle = indexByTitle(await db.select(listed).from(events).where(recent));
    const sentRows = await db
      .select({ alertId: emailAlertEvents.alertId, eventId: emailAlertEvents.eventId })
      .from(emailAlertEvents)
      .innerJoin(emailAlerts, eq(emailAlerts.id, emailAlertEvents.alertId))
      .innerJoin(events, eq(events.id, emailAlertEvents.eventId))
      .where(and(eq(emailAlerts.kind, 'search'), recent));
    for (const { alertId, eventId } of sentRows) {
      const sent = shared.sent.get(alertId) ?? new Set();
      sent.add(eventId);
      shared.sent.set(alertId, sent);
    }
  }
  if (alerts.some((alert) => alert.kind === 'thursday')) {
    shared.thursday = (await loadThursdayIssue(today)).picks;
  }
  if (alerts.some((alert) => alert.kind === 'top30')) {
    const candidates = await queryTop30CategoryEvents('overall', TOP30_SIZE * 2);
    shared.top30 = mergeTop30CategoryEvents(candidates).slice(0, TOP30_SIZE);
  }
  return shared;
}

type SentEvent = Pick<typeof emailAlertEvents.$inferInsert, 'alertId' | 'eventId'>;

/** A person's email and the events it accounts for, or null when there is nothing to tell them. */
export function composeFor(
  person: Pick<Person, 'token' | 'alerts'>,
  shared: Shared
): { email: Email; records: SentEvent[] } | null {
  const records: SentEvent[] = [];
  const sections: AlertSection[] = [];
  const thursday = person.alerts.some((alert) => alert.kind === 'thursday') ? shared.thursday : [];
  let top30: EmailEvent[] = [];
  // An event is shown once in a message: as a Thursday pick, or under the first alert it fits
  const shown = new Set(thursday.map(({ event }) => event.id));

  for (const alert of person.alerts) {
    if (alert.kind === 'thursday') {
      records.push(...thursday.map(({ event }) => ({ alertId: alert.id, eventId: event.id })));
    } else if (alert.kind === 'top30') {
      top30 = shared.top30;
    } else {
      const found = newEventsForAlert(
        alert,
        shared.sent.get(alert.id) ?? new Set(),
        shared.events,
        shared.listedByTitle,
        shared.bounds
      );
      // The ones past the first ten are behind the "and 14 more" link, so they count as sent too
      records.push(
        ...found
          .flatMap(({ event, otherDates }) => [event, ...otherDates])
          .map((event) => ({ alertId: alert.id, eventId: event.id }))
      );
      const rest = found.filter(({ event }) => !shown.has(event.id));
      if (rest.length === 0) continue;
      const top = rest.slice(0, MAX_EVENTS_PER_ALERT);
      top.forEach(({ event }) => shown.add(event.id));
      sections.push({
        label: alert.label,
        events: top.sort(byDate),
        more: rest.length - top.length,
        path: feedPath(alert.filters),
      });
    }
  }
  if (thursday.length === 0 && sections.length === 0 && top30.length === 0) return null;
  return { email: digestEmail({ thursday, sections, top30 }, person.token), records };
}

const byDate = (a: NewEvent, b: NewEvent) =>
  a.event.startDate.getTime() - b.event.startDate.getTime();

async function sendTo(
  person: Person,
  shared: Shared,
  today: string,
  send: SendAlerts
): Promise<'sent' | 'nothingNew' | 'inactive' | 'refused' | 'unknown' | 'skipped'> {
  const composed = composeFor(person, shared);
  if (!composed) return 'nothingNew';
  if (!(await claim(person, composed.records, today, shared.now))) return 'skipped';

  const outcome = await send(person.email, composed.email, person.token);
  if (outcome === 'inactive') {
    await db
      .update(emailSubscribers)
      .set({ status: 'bounced' })
      .where(and(eq(emailSubscribers.id, person.id), eq(emailSubscribers.status, 'confirmed')));
  } else if (outcome === 'refused') {
    await release(person, composed.records);
  }
  return outcome;
}

/** Write down, before sending, that this person had today's email and what was in it. */
async function claim(
  person: Person,
  records: SentEvent[],
  today: string,
  sentAt: Date
): Promise<boolean> {
  try {
    return await db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(emailSubscribers)
        .set({ lastSentOn: today })
        .where(
          and(
            eq(emailSubscribers.id, person.id),
            eq(emailSubscribers.status, 'confirmed'),
            notSentOn(today)
          )
        )
        .returning({ id: emailSubscribers.id });
      if (!claimed) return false;
      const alertIds = person.alerts.map((alert) => alert.id);
      const current = await tx
        .select({ id: emailAlerts.id })
        .from(emailAlerts)
        .where(inArray(emailAlerts.id, alertIds))
        .for('key share');
      // They removed an alert since this run read them: undo the claim and leave it for next time
      if (current.length < alertIds.length) throw new AlertsChanged();
      if (records.length > 0) {
        await tx.insert(emailAlertEvents).values(records.map((record) => ({ ...record, sentAt })));
      }
      return true;
    });
  } catch (error) {
    // Nothing was written. Anything else here is an event deleted since it was read, or the database
    if (!(error instanceof AlertsChanged)) {
      console.error('[EmailAlerts] Could not claim a send:', withoutQueryValues(error));
    }
    return false;
  }
}

class AlertsChanged extends Error {}

/** Postmark didn't take it, so it's as if it was never tried. */
async function release(person: Person, records: SentEvent[]): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(emailSubscribers)
      .set({ lastSentOn: person.lastSentOn })
      .where(eq(emailSubscribers.id, person.id));
    for (const alertId of new Set(records.map((record) => record.alertId))) {
      const eventIds = records.filter((r) => r.alertId === alertId).map((r) => r.eventId);
      await tx
        .delete(emailAlertEvents)
        .where(
          and(eq(emailAlertEvents.alertId, alertId), inArray(emailAlertEvents.eventId, eventIds))
        );
    }
  });
}
