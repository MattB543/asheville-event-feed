import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import {
  emailAlertEvents,
  emailAlerts,
  emailSignups,
  emailSubscribers,
  events,
  seasonPicks,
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
      scoreAshevilleWeird: 5,
      scoreSocial: 5,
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
  process.env.EMAIL_POSTAL_ADDRESS = '1 Example St, Asheville, NC';
  process.env.THURSDAY_EMAIL_ENABLED = 'true';
  outbox.length = 0;
  post.mockReset().mockImplementation((to, { subject, htmlBody, textBody }, token) => {
    outbox.push({ to, subject, html: htmlBody, text: textBody, token });
    return Promise.resolve('sent');
  });
  await db.execute(
    sql`TRUNCATE email_subscribers, email_signups, events, season_picks, top30_ranks CASCADE`
  );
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
    expect(last().text).toContain(`/emails/manage?t=${person.token}&stop=1`);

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

  it('counts an event once in the subject, however many alerts it fits', async () => {
    await subscribe('pat@example.com', [
      TRIVIA,
      { filters: { search: 'quiz' }, label: 'Events matching “quiz”' },
    ]);
    for (let i = 0; i < 14; i++) await list(`Quiz number ${i}`);
    await run(WEDNESDAY);
    expect(last().subject).toBe('14 new events for your alerts');
  });

  it('stays well under what Gmail cuts off, with links in place of the events left out', async () => {
    const wordy = 'Something long to say about it, with more words than anyone needs. '.repeat(6);
    const long = {
      aiSummary: wordy,
      description: wordy,
      organizer: 'The Greater Asheville Association of Quiz and Trivia Organizers',
      price: 'From $12 in advance to $40 at the door',
      imageUrl: `https://images.example.com/${'a'.repeat(400)}.jpg?w=800&h=600`,
    };
    const tags = Array.from({ length: 20 }, (_, i) => `Kind of event number ${i}`);
    await subscribe('pat@example.com', [
      { kind: 'thursday', frequency: 'weekly' },
      ...tags.map((tag) => ({ filters: { tagsInclude: [tag] }, label: tag })),
    ]);
    // A Top 30 of its own is the 21st, one more than we allow
    await db
      .update(emailAlerts)
      .set({ kind: 'top30', filters: {} })
      .where(eq(emailAlerts.label, tags[19]));
    const name = 'A long evening of questions, answers, prizes and music with friends';
    for (const [i, tag] of tags.entries()) {
      for (let j = 0; j < 12; j++) await list(`${name} ${i} ${j}`, { ...long, tags: [tag] });
    }
    for (let i = 0; i < 30; i++) {
      await list(`${name}, weekend ${i}`, {
        ...long,
        tags: [],
        score: 25,
        startDate: parseAsEastern(addDaysToDateString(issue, 1), '19:00:00'),
      });
    }
    await run(THURSDAY);
    expect(last().text).toContain('THIS WEEK’S TOP 30');
    expect(last().text.match(/^And 2 more: /gm)).toHaveLength(2);
    expect(last().text.match(/^See 12 new events: /gm)).toHaveLength(17);
    expect(Buffer.byteLength(last().html)).toBeLessThan(85_000);
    // What only the links lead to counts as sent
    expect(await db.$count(emailAlertEvents)).toBe(19 * 12 + 30);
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

  it('leaves out what runs every day, as the feed does', async () => {
    await subscribe('pat@example.com', [TRIVIA]);
    await list('Quiz Museum', { recurringType: 'daily' });
    expect(await run(WEDNESDAY)).toMatchObject({ sent: 0, nothingNew: 1 });
  });

  it('keeps a title with line breaks on one subject line', async () => {
    await subscribe('pat@example.com', [TRIVIA]);
    await list('Quiz\r\nBcc: x\u0007  Night');
    await run(WEDNESDAY);
    expect(last().subject).toBe('New: Quiz Bcc: x Night');
  });

  it('writes down more events than one statement can hold', async () => {
    const tags = Array.from({ length: 8 }, (_, i) => `Tag ${i}`);
    await subscribe(
      'pat@example.com',
      tags.map((tag) => ({ filters: { tagsInclude: [tag] }, label: tag }))
    );
    const { id, ...sample } = await list('Quiz One', { tags });
    await db.delete(events).where(eq(events.id, id));
    for (let i = 0; i < 6; i++) {
      await db.insert(events).values(
        Array.from({ length: 500 }, (_, j) => {
          const n = i * 500 + j;
          return {
            ...sample,
            title: `Quiz ${n}`,
            sourceId: `n${n}`,
            url: `https://example.com/n${n}`,
          };
        })
      );
    }
    expect(await run(WEDNESDAY)).toMatchObject({ sent: 1 });
    expect(await db.$count(emailAlertEvents)).toBe(24_000);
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

  it('does nothing at all without a postal address', async () => {
    await subscribe('pat@example.com', [TRIVIA]);
    await list('Quiz One');
    process.env.EMAIL_POSTAL_ADDRESS = '';
    expect(await run(WEDNESDAY)).toMatchObject({ due: 0 });
    expect(post).not.toHaveBeenCalled();
  });

  it('forgets who never confirmed, and sign-up attempts after a day', async () => {
    const old = new Date(WEDNESDAY.getTime() - 15 * DAY);
    const never = await subscribe('never@example.com', [TRIVIA]);
    await db.update(emailSubscribers).set({ status: 'pending', createdAt: old });
    await db.update(emailAlerts).set({ confirmedAt: null, createdAt: old });
    await subscribe('active@example.com', [TRIVIA]);
    await db.insert(emailSignups).values([
      { ipHash: 'old', createdAt: new Date(WEDNESDAY.getTime() - 25 * 60 * 60 * 1000) },
      { ipHash: 'recent', createdAt: new Date(WEDNESDAY.getTime() - 23 * 60 * 60 * 1000) },
    ]);
    await run(WEDNESDAY);
    const left = await db.select().from(emailSubscribers);
    expect(left.map(({ email }) => email)).toEqual(['active@example.com']);
    expect(left.map(({ id }) => id)).not.toContain(never.id);
    expect((await db.select().from(emailSignups)).map(({ ipHash }) => ipHash)).toEqual(['recent']);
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
      problem: 'Postmark refused several emails in a row, or didn’t answer',
    });
    expect(await db.select().from(emailAlertEvents)).toHaveLength(0);
    post.mockResolvedValue('sent');
    expect(await run(WEDNESDAY)).toMatchObject({ due: 12, sent: 12 });
  });

  it('leaves a later day’s claim alone when a refusal comes in late', async () => {
    const person = await subscribe('pat@example.com', [TRIVIA]);
    await list('Quiz One');
    const later = addDaysToDateString(issue, 3);
    post.mockImplementationOnce(async () => {
      await db
        .update(emailSubscribers)
        .set({ lastSentOn: later })
        .where(eq(emailSubscribers.id, person.id));
      return 'refused';
    });
    expect(await run(WEDNESDAY)).toMatchObject({ refused: 1 });
    expect((await db.select().from(emailSubscribers))[0].lastSentOn).toBe(later);
  });

  it('is a failed run when most of it didn’t go out', async () => {
    for (let i = 0; i < 3; i++) await subscribe(`person${i}@example.com`, [TRIVIA]);
    await list('Quiz One');
    // Only the claim writes this column
    await db.execute(sql`ALTER TABLE email_alert_events RENAME COLUMN sent_at TO sent_gone`);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await run(WEDNESDAY)).toMatchObject({
        failed: 3,
        skipped: 0,
        problem: 'Most emails failed',
      });
    } finally {
      logged.mockRestore();
      await db.execute(sql`ALTER TABLE email_alert_events RENAME COLUMN sent_gone TO sent_at`);
    }
    post.mockResolvedValueOnce('unknown').mockResolvedValue('sent');
    const next = await run(WEDNESDAY);
    expect(next).toMatchObject({ sent: 2, unknown: 1 });
    expect(next.problem).toBeUndefined();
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

  it('respects someone who stops, or removes or changes an alert, while it is running', async () => {
    const people: Awaited<ReturnType<typeof subscribe>>[] = [];
    for (let i = 0; i < 8; i++) people.push(await subscribe(`person${i}@example.com`, [TRIVIA]));
    await list('Quiz One');
    // The order is new each day; whoever isn't in the first five has a change of mind meanwhile
    const inOrder = await db
      .select({ id: emailSubscribers.id })
      .from(emailSubscribers)
      .orderBy(sql`md5(${emailSubscribers.id}::text || ${addDaysToDateString(issue, -1)}::text)`);
    const [stops, removes, changes] = inOrder
      .slice(5)
      .map(({ id }) => people.find((person) => person.id === id)!);
    const byPerson = (id: string) => eq(emailAlerts.subscriberId, id);
    post.mockImplementation(async (to) => {
      outbox.push({ to, subject: '', html: '', text: '', token: '' });
      await db
        .update(emailSubscribers)
        .set({ status: 'unsubscribed' })
        .where(eq(emailSubscribers.id, stops.id));
      await db.delete(emailAlerts).where(byPerson(removes.id));
      await db.update(emailAlerts).set({ frequency: 'weekly' }).where(byPerson(changes.id));
      return 'sent';
    });
    expect(await run(WEDNESDAY)).toMatchObject({ due: 8, sent: 5, skipped: 3 });
    const sentTo = outbox.map(({ to }) => to);
    for (const person of [stops, removes, changes]) expect(sentTo).not.toContain(person.email);
    // Their day isn't used up either
    const [after] = await db
      .select()
      .from(emailSubscribers)
      .where(eq(emailSubscribers.id, changes.id));
    expect(after.lastSentOn).toBeNull();
  });
});

describe('Thursday', () => {
  const THURSDAY_EMAIL: Wanted = { kind: 'thursday', frequency: 'weekly', label: 'Thursday' };
  const TOP30: Wanted = { kind: 'top30', frequency: 'weekly', label: 'New in the Top 30' };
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
    expect(last().subject).toMatch(/^Things to do on Fri, Sat, and Sun \(\w+ \d+\)$/);
    expect(last().text).toMatch(/^THINGS TO DO ON FRI, SAT, AND SUN\n\nFRIDAY, /);
    expect(last().text).toContain('NEW: TRIVIA');
    expect(last().text).toContain('THIS WEEK’S TOP 7');
    const guide = 'https://nathansnewsletter.com/';
    expect(last().text).toContain(guide);
    expect(last().html).toContain(`href="${guide}"`);
    // Right after the picks, which are all it goes with
    expect(last().text.indexOf(guide)).toBeLessThan(last().text.indexOf('NEW: TRIVIA'));
    await subscribe('sam@example.com', [TOP30]);
    await run(THURSDAY);
    expect(last().to).toBe('sam@example.com');
    expect(last().text).not.toContain(guide);
  });

  it('sends the whole Top 30 once, then only what joined it since', async () => {
    await subscribe('pat@example.com', [TOP30]);
    const weekly = { organizer: 'Alpha Club' };
    await weekend('Alpha', { ...weekly, score: 26 });
    await weekend('Bravo', { score: 25 });
    post.mockResolvedValueOnce('refused');
    expect(await run(THURSDAY)).toMatchObject({ refused: 1 });
    // Not a first one if it never went out
    expect(await run(THURSDAY)).toMatchObject({ sent: 1 });
    expect(last().text).toMatch(/^THIS WEEK’S TOP 2\n\n1\. Alpha\n[^]*\n2\. Bravo\n/);

    const later = { startDate: parseAsEastern(addDaysToDateString(issue, 8), '19:00:00') };
    await weekend('Alpha', { ...weekly, ...later, score: 28 });
    await weekend('Charlie', { ...later, score: 27 });
    expect(await run(NEXT_THURSDAY)).toMatchObject({ sent: 1 });
    expect(last().subject).toBe('New in the Top 30: Charlie');
    expect(last().text).toMatch(/^NEW IN THE TOP 30\n\n#2 Charlie\n/);
    expect(last().text).not.toMatch(/Alpha|Bravo/);

    expect(await run(morning(14))).toMatchObject({ due: 1, sent: 0, nothingNew: 1 });
    // Someone who signs up now still starts with all of it
    await subscribe('sam@example.com', [TOP30]);
    expect(await run(morning(14))).toMatchObject({ sent: 1 });
    expect(last().to).toBe('sam@example.com');
    expect(last().text).toMatch(/^THIS WEEK’S TOP 4\n/);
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
    for (const title of names) expect(last().text).toContain(title);

    // The same three come back a week later, with three others
    const later = { startDate: parseAsEastern(addDaysToDateString(issue, 8), '19:00:00') };
    for (const title of [...names, 'Delta', 'Echo', 'Foxtrot']) await weekend(title, later);
    await run(NEXT_THURSDAY);
    expect(outbox).toHaveLength(2);
    expect(last().text).toMatch(/Delta/);
    expect(last().text).not.toMatch(/Alpha|Bravo|Charlie/);
  });

  it('gives a second run the same picks, for only the people the first one missed', async () => {
    const weekly = [THURSDAY_EMAIL, TOP30, { ...TRIVIA, frequency: 'weekly' as const }];
    await subscribe('first@example.com', weekly);
    const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel'];
    const day = addDaysToDateString(issue, 1);
    for (const [i, name] of names.entries()) {
      await weekend(name, { score: 20 - i, startDate: parseAsEastern(day, `${12 + i}:00:00`) });
    }
    await list('Quiz One');
    await run(THURSDAY);
    // One row per pick, whoever gets them
    expect(await db.$count(seasonPicks)).toBe(6);
    // Quiz One for the alert, and all nine as the Top 30
    expect(await db.$count(emailAlertEvents)).toBe(10);

    // By the second run the rankings are the other way round
    for (const [i, title] of names.entries()) {
      await db
        .update(events)
        .set({ score: 13 + i })
        .where(eq(events.title, title));
    }
    await subscribe('second@example.com', weekly);
    expect(await run(new Date(THURSDAY.getTime() + 60 * 60 * 1000))).toMatchObject({
      due: 1,
      sent: 1,
    });
    expect(outbox.map(({ to }) => to)).toEqual(['first@example.com', 'second@example.com']);
    // The same events, though the order follows the rankings
    const picks = outbox.map(({ text }) => {
      const issueText = text.slice(0, text.indexOf('Want more?'));
      return names.filter((name) => issueText.includes(`\n${name}\n`));
    });
    expect(picks[0]).toHaveLength(6);
    expect(picks[1]).toEqual(picks[0]);
    expect(await db.$count(seasonPicks)).toBe(6);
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
