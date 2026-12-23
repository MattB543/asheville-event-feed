import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import {
  emailAlertEvents,
  emailAlerts,
  emailSubscribers,
  events,
  top30Ranks,
} from '@/lib/db/schema';
import { addDaysToDateString } from '@/lib/utils/dateFilters';
import { getTodayStringEastern, parseAsEastern } from '@/lib/utils/timezone';
import type { AlertFilters, AlertFrequency, AlertKind } from './filters';
import { nextIssueDate } from './picks';
import { sendDueEmails, type SendAlerts } from './send';
import { setDropped } from './thursday';

const DAY = 24 * 60 * 60 * 1000;
// The feed's queries go by the real date, so the runs happen on the next Thursday and around it
const issue = nextIssueDate(new Date(Date.now() + 2 * DAY));
const morning = (days: number) => new Date(Date.parse(`${issue}T11:30:00Z`) + days * DAY);
const WEDNESDAY = morning(-1);
const THURSDAY = morning(0);
const FRIDAY = morning(1);
const NEXT_THURSDAY = morning(7);
const SIGNED_UP = morning(-3);

const outbox: { to: string; subject: string; html: string; text: string; token: string }[] = [];
const post = vi.fn<SendAlerts>();
const run = (now: Date) => sendDueEmails({ now, send: post });
const last = () => outbox[outbox.length - 1];

interface Wanted {
  kind?: AlertKind;
  filters?: AlertFilters;
  frequency?: AlertFrequency;
  label?: string;
}
async function subscribe(email: string, wanted: Wanted[]) {
  const [person] = await db
    .insert(emailSubscribers)
    .values({
      email,
      status: 'confirmed',
      token: `token-of-${email.split('@')[0]}`,
      signedUpOn: 'emails',
    })
    .returning();
  const rows = await db
    .insert(emailAlerts)
    .values(
      wanted.map(({ kind = 'search', filters = {}, frequency = 'daily', label = 'Trivia' }) => ({
        subscriberId: person.id,
        kind,
        filters,
        label,
        frequency,
        createdAt: SIGNED_UP,
        confirmedAt: SIGNED_UP,
      }))
    )
    .returning();
  return { ...person, alerts: rows };
}
const TRIVIA: Wanted = { filters: { tagsInclude: ['Trivia'] } };

let made = 0;
async function list(title: string, overrides: Partial<typeof events.$inferInsert> = {}) {
  made += 1;
  const [row] = await db
    .insert(events)
    .values({
      sourceId: `e${made}`,
      source: 'AVL_TODAY',
      title,
      description: `${title}: what happens, who it is for and what to bring, in the listing’s own words.`,
      startDate: parseAsEastern(addDaysToDateString(issue, 9), '19:00:00'),
      location: `Hall ${made}, ${made} Main St, Asheville, NC`,
      organizer: `Organizer ${made}`,
      price: '$10',
      tags: ['Trivia'],
      score: 15,
      url: `https://example.com/${made}`,
      createdAt: new Date(SIGNED_UP.getTime() + DAY),
      ...overrides,
    })
    .returning();
  return row;
}

beforeEach(async () => {
  process.env.POSTMARK_API_KEY = 'test-key';
  process.env.POSTMARK_FROM_EMAIL = 'hello@example.com';
  process.env.POSTMARK_BROADCAST_STREAM = 'alerts';
  process.env.THURSDAY_EMAIL_ENABLED = 'true';
  outbox.length = 0;
  post.mockReset().mockImplementation((to, { subject, htmlBody, textBody }, token) => {
    outbox.push({ to, subject, html: htmlBody, text: textBody, token });
    return Promise.resolve('sent');
  });
  await db.execute(sql`TRUNCATE email_subscribers, events, season_picks, top30_ranks CASCADE`);
});

describe('the daily run', () => {
  it('sends new matches once, and nothing when there is nothing new', async () => {
    const person = await subscribe('pat@example.com', [TRIVIA]);
    await list('Quiz One');
    await list('Pottery', { tags: ['Crafts'] });
    await list('Old Quiz', { createdAt: new Date(SIGNED_UP.getTime() - DAY) });

    expect(await run(WEDNESDAY)).toMatchObject({ due: 1, sent: 1 });
    expect(last()).toMatchObject({ to: 'pat@example.com', subject: 'New: Quiz One' });
    expect(last().html).not.toMatch(/Pottery|Old Quiz|pat@example\.com/);
    expect(last().html).toContain(`/emails/manage?t=${person.token}&stop=1`);

    expect(await run(WEDNESDAY)).toMatchObject({ due: 0 });
    expect(await run(THURSDAY)).toMatchObject({ due: 1, sent: 0, nothingNew: 1 });
    await list('Quiz Two');
    expect(await run(FRIDAY)).toMatchObject({ sent: 1 });
    expect(last().html).toContain('Quiz Two');
    expect(last().html).not.toContain('Quiz One');
  });

  it('finds an event whose tags came after an earlier run', async () => {
    await subscribe('pat@example.com', [TRIVIA]);
    const late = await list('Untagged Night', { tags: null });
    expect(await run(WEDNESDAY)).toMatchObject({ nothingNew: 1 });
    await db
      .update(events)
      .set({ tags: ['Trivia'] })
      .where(eq(events.id, late.id));
    expect(await run(THURSDAY)).toMatchObject({ sent: 1 });
  });

  it('puts all of one person’s alerts in one email and shows an event once', async () => {
    await subscribe('pat@example.com', [
      TRIVIA,
      { filters: { search: 'quiz' }, label: 'Events matching “quiz”' },
      { filters: { tagsInclude: ['Crafts'] }, label: 'Crafts' },
    ]);
    await list('Quiz One');
    await list('Pottery', { tags: ['Crafts'] });
    expect(await run(WEDNESDAY)).toMatchObject({ sent: 1 });
    expect(outbox).toHaveLength(1);
    expect(last().text.match(/^Quiz One$/gm)).toHaveLength(1);
    expect(last().text).toContain('Pottery');
    // Counted as sent for the second alert too, so it doesn't turn up there tomorrow
    expect(await db.select().from(emailAlertEvents)).toHaveLength(3);
    expect(await run(THURSDAY)).toMatchObject({ sent: 0 });
  });

  it('shows ten events and a link to the rest', async () => {
    await subscribe('pat@example.com', [TRIVIA]);
    for (let i = 0; i < 14; i++) await list(`Quiz number ${i}`);
    await run(WEDNESDAY);
    expect(last().text).toContain('And 4 more: https://www.avlgo.com/events?tagsInclude=Trivia');
    expect(last().text.match(/^Quiz number \d+$/gm)).toHaveLength(10);
    expect(last().subject).toBe('New: Trivia (14)');
    expect(await run(THURSDAY)).toMatchObject({ sent: 0 });
  });

  it('leaves out hidden, removed, dead and spam events, and repeat dates of a known series', async () => {
    await subscribe('pat@example.com', [TRIVIA]);
    await list('Hidden Quiz', { hidden: true });
    await list('Copied Quiz', { dedupedAt: new Date() });
    await list('Dead Quiz', { deadAt: new Date() });
    await list('Weekly Quiz', {
      organizer: 'Quiz Co',
      createdAt: new Date(SIGNED_UP.getTime() - 30 * DAY),
      startDate: parseAsEastern(addDaysToDateString(getTodayStringEastern(), -14), '19:00:00'),
    });
    await list('Weekly Quiz', { organizer: 'Quiz Co' });
    expect(await run(WEDNESDAY)).toMatchObject({ sent: 0, nothingNew: 1 });
  });

  it('sends weekly alerts on Thursday, together with the daily ones', async () => {
    await subscribe('pat@example.com', [
      { ...TRIVIA, frequency: 'weekly' },
      { filters: { tagsInclude: ['Crafts'] }, label: 'Crafts' },
    ]);
    await list('Quiz One');
    expect(await run(WEDNESDAY)).toMatchObject({ due: 1, sent: 0 });
    await list('Pottery', { tags: ['Crafts'] });
    expect(await run(THURSDAY)).toMatchObject({ sent: 1 });
    expect(last().text).toContain('Quiz One');
    expect(last().text).toContain('Pottery');
  });

  it('sends nothing to anyone unconfirmed, stopped or bounced', async () => {
    await list('Quiz One');
    for (const status of ['pending', 'unsubscribed', 'bounced']) {
      const person = await subscribe(`${status}@example.com`, [TRIVIA]);
      await db.update(emailSubscribers).set({ status }).where(eq(emailSubscribers.id, person.id));
    }
    const waiting = await subscribe('waiting@example.com', [TRIVIA]);
    await db
      .update(emailAlerts)
      .set({ confirmedAt: null })
      .where(eq(emailAlerts.subscriberId, waiting.id));
    expect(await run(WEDNESDAY)).toMatchObject({ due: 0 });
    expect(post).not.toHaveBeenCalled();
  });

  it('does nothing at all without a Broadcast stream', async () => {
    await subscribe('pat@example.com', [TRIVIA]);
    await list('Quiz One');
    process.env.POSTMARK_BROADCAST_STREAM = ' ';
    expect(await run(WEDNESDAY)).toMatchObject({ due: 0 });
    expect(post).not.toHaveBeenCalled();
  });

  it('forgets who never confirmed, and where sign-ups came from', async () => {
    const old = new Date(WEDNESDAY.getTime() - 15 * DAY);
    const never = await subscribe('never@example.com', [TRIVIA]);
    await db.update(emailSubscribers).set({ status: 'pending', createdAt: old });
    await db.update(emailAlerts).set({ confirmedAt: null, createdAt: old });
    const active = await subscribe('active@example.com', [TRIVIA]);
    await db
      .update(emailAlerts)
      .set({ ipHash: 'abc' })
      .where(eq(emailAlerts.subscriberId, active.id));
    await run(WEDNESDAY);
    const left = await db.select().from(emailSubscribers);
    expect(left.map(({ email }) => email)).toEqual(['active@example.com']);
    expect(left.map(({ id }) => id)).not.toContain(never.id);
    expect((await db.select().from(emailAlerts)).map(({ ipHash }) => ipHash)).toEqual([null]);
  });
});

describe('never twice', () => {
  it('sends each person one email when two runs overlap', async () => {
    const people = Array.from({ length: 12 }, (_, i) => `person${i}@example.com`);
    for (const email of people) await subscribe(email, [TRIVIA]);
    await list('Quiz One');
    post.mockImplementation(async (to, { subject, htmlBody, textBody }, token) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      outbox.push({ to, subject, html: htmlBody, text: textBody, token });
      return 'sent';
    });
    const runs = await Promise.all([run(WEDNESDAY), run(WEDNESDAY), run(WEDNESDAY)]);
    expect(outbox.map(({ to }) => to).sort()).toEqual([...people].sort());
    expect(runs.reduce((sum, { sent }) => sum + sent, 0)).toBe(12);
    expect(await db.select().from(emailAlertEvents)).toHaveLength(12);
  });

  it('doesn’t resend after dying mid-send, that day or later, and gets to the rest', async () => {
    for (let i = 0; i < 8; i++) await subscribe(`person${i}@example.com`, [TRIVIA]);
    await list('Quiz One');
    const tried: string[] = [];
    post.mockImplementation((to) => {
      tried.push(to);
      // Killed with the first batch on its way out: nothing after this line ever happens
      return new Promise(() => {});
    });
    void run(WEDNESDAY);
    await vi.waitFor(() => expect(tried).toHaveLength(5), 15_000);

    post.mockImplementation((to) => {
      tried.push(to);
      return Promise.resolve('sent');
    });
    expect(await run(WEDNESDAY)).toMatchObject({ due: 3, sent: 3 });
    expect(await run(THURSDAY)).toMatchObject({ sent: 0 });
    expect(new Set(tried).size).toBe(8);
    expect(tried).toHaveLength(8);
  });

  it('doesn’t try again when it can’t tell whether the email went out', async () => {
    await subscribe('pat@example.com', [TRIVIA]);
    await list('Quiz One');
    post.mockResolvedValueOnce('unknown');
    expect(await run(WEDNESDAY)).toMatchObject({ unknown: 1 });
    expect(await run(WEDNESDAY)).toMatchObject({ due: 0 });
    expect(await run(THURSDAY)).toMatchObject({ sent: 0 });
  });

  it('goes on to the others when one person’s send breaks', async () => {
    for (let i = 0; i < 7; i++) await subscribe(`person${i}@example.com`, [TRIVIA]);
    await list('Quiz One');
    post.mockRejectedValueOnce(new Error('broken'));
    expect(await run(WEDNESDAY)).toMatchObject({ sent: 6, unknown: 1 });
    expect(await run(WEDNESDAY)).toMatchObject({ due: 0 });
  });

  it('puts back what Postmark refused, and stops when it refuses everything', async () => {
    for (let i = 0; i < 12; i++) await subscribe(`person${i}@example.com`, [TRIVIA]);
    await list('Quiz One');
    post.mockResolvedValue('refused');
    expect(await run(WEDNESDAY)).toMatchObject({
      refused: 5,
      leftOver: 7,
      problem: 'Postmark refused 5 emails in a row',
    });
    expect(await db.select().from(emailAlertEvents)).toHaveLength(0);
    post.mockResolvedValue('sent');
    expect(await run(WEDNESDAY)).toMatchObject({ due: 12, sent: 12 });
  });

  it('marks an address Postmark gave up on and doesn’t try it again', async () => {
    await subscribe('gone@example.com', [TRIVIA]);
    await list('Quiz One');
    post.mockResolvedValueOnce('inactive');
    expect(await run(WEDNESDAY)).toMatchObject({ inactive: 1 });
    await list('Quiz Two');
    expect(await run(THURSDAY)).toMatchObject({ due: 0 });
    expect((await db.select().from(emailSubscribers))[0].status).toBe('bounced');
  });

  it('respects someone who stops, or removes an alert, while it is running', async () => {
    for (let i = 0; i < 5; i++) await subscribe(`person${i}@example.com`, [TRIVIA]);
    // The first five go first: these two had one before
    const stops = await subscribe('stops@example.com', [TRIVIA]);
    const removes = await subscribe('removes@example.com', [TRIVIA]);
    await db
      .update(emailSubscribers)
      .set({ lastSentOn: '2026-01-01' })
      .where(sql`${emailSubscribers.email} IN ('stops@example.com', 'removes@example.com')`);
    await list('Quiz One');
    post.mockImplementation(async (to) => {
      outbox.push({ to, subject: '', html: '', text: '', token: '' });
      await db
        .update(emailSubscribers)
        .set({ status: 'unsubscribed' })
        .where(eq(emailSubscribers.id, stops.id));
      await db.delete(emailAlerts).where(eq(emailAlerts.subscriberId, removes.id));
      return 'sent';
    });
    expect(await run(WEDNESDAY)).toMatchObject({ due: 7, sent: 5, skipped: 2 });
    expect(outbox.map(({ to }) => to)).not.toContain('stops@example.com');
    const [after] = await db
      .select()
      .from(emailSubscribers)
      .where(eq(emailSubscribers.id, removes.id));
    expect(after.lastSentOn).toBe('2026-01-01');
  });
});

describe('Thursday', () => {
  const THURSDAY_EMAIL: Wanted = { kind: 'thursday', frequency: 'weekly', label: 'Thursday' };
  const TOP30: Wanted = { kind: 'top30', frequency: 'weekly', label: 'The weekly Top 30' };
  const weekend = (title: string, overrides: Partial<typeof events.$inferInsert> = {}) =>
    list(title, {
      startDate: parseAsEastern(addDaysToDateString(issue, 1), '19:00:00'),
      tags: [],
      ...overrides,
    });

  it('sends the picks, the Top 30 and the alerts as one email', async () => {
    await subscribe('pat@example.com', [THURSDAY_EMAIL, TOP30, TRIVIA]);
    for (const name of ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'])
      await weekend(name);
    await list('Quiz One');
    expect(await run(THURSDAY)).toMatchObject({ sent: 1 });
    expect(last().subject).toMatch(/^This weekend: \w+ and 4 more$/);
    expect(last().text).toContain('FIVE THINGS FOR THIS WEEKEND');
    expect(last().text).toContain('NEW: TRIVIA');
    expect(last().text).toContain('THIS WEEK’S TOP 7');
  });

  it('shows a pick that also fits an alert once, and not under that alert a day later', async () => {
    await subscribe('pat@example.com', [TRIVIA, THURSDAY_EMAIL]);
    await weekend('Alpha', { tags: ['Trivia'] });
    for (const name of ['Bravo', 'Charlie']) await weekend(name);
    await run(THURSDAY);
    expect(last().text).not.toContain('NEW: TRIVIA');
    expect(last().text.match(/^Alpha$/gm)).toHaveLength(1);
    expect(await run(new Date(THURSDAY.getTime() + DAY))).toMatchObject({ sent: 0, nothingNew: 1 });
  });

  it('doesn’t pick the same event or title again the next week', async () => {
    await subscribe('pat@example.com', [THURSDAY_EMAIL]);
    const names = ['Alpha', 'Bravo', 'Charlie'];
    for (const title of names) await weekend(title);
    await run(THURSDAY);
    expect(last().subject).toContain('and 2 more');

    // The same three come back a week later, with three others
    const later = { startDate: parseAsEastern(addDaysToDateString(issue, 8), '19:00:00') };
    for (const title of [...names, 'Delta', 'Echo', 'Foxtrot']) await weekend(title, later);
    await run(NEXT_THURSDAY);
    expect(outbox).toHaveLength(2);
    expect(last().text).toMatch(/Delta/);
    expect(last().text).not.toMatch(/Alpha|Bravo|Charlie/);
  });

  it('gives a second run the same day the same picks', async () => {
    await subscribe('first@example.com', [THURSDAY_EMAIL]);
    for (const name of ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel'])
      await weekend(name);
    await run(THURSDAY);
    await subscribe('second@example.com', [THURSDAY_EMAIL]);
    await run(THURSDAY);
    expect(outbox[1].subject).toBe(outbox[0].subject);
  });

  it('leaves out what an admin dropped, and says when one is good alone', async () => {
    await subscribe('pat@example.com', [THURSDAY_EMAIL]);
    const picks = [];
    for (const name of ['Alpha', 'Bravo', 'Charlie', 'Delta']) picks.push(await weekend(name));
    await setDropped(issue, picks[0].id, true);
    await db.insert(top30Ranks).values({
      category: 'social',
      eventId: picks[1].id,
      rank: 1,
      title: 'Bravo',
    });
    await run(THURSDAY);
    expect(last().text).not.toContain('Alpha');
    expect(last().text).toMatch(/Bravo\n.*\nA good one to go to on your own/);
    expect(last().text.match(/on your own/g)).toHaveLength(1);
  });

  it('is left out while it’s switched off, and never sent with fewer than three picks', async () => {
    await subscribe('pat@example.com', [THURSDAY_EMAIL]);
    await weekend('Alpha');
    await weekend('Bravo');
    expect(await run(THURSDAY)).toMatchObject({ due: 1, nothingNew: 1 });
    await weekend('Charlie');
    process.env.THURSDAY_EMAIL_ENABLED = '';
    expect(await run(THURSDAY)).toMatchObject({ due: 0 });
    process.env.THURSDAY_EMAIL_ENABLED = 'true';
    expect(await run(THURSDAY)).toMatchObject({ sent: 1 });
  });
});
