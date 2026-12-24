import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { events } from '@/lib/db/schema';
import { nextIssueDate } from '@/lib/emails/picks';
import { loadThursdayIssue } from '@/lib/emails/thursday';
import { addDaysToDateString } from '@/lib/utils/dateFilters';
import { parseAsEastern } from '@/lib/utils/timezone';

const ADMIN = '11111111-1111-4111-8111-111111111111';
const VISITOR = '22222222-2222-4222-8222-222222222222';
let signedIn: string | null = null;
const sendOnStream = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createClient: () =>
    Promise.resolve({
      auth: {
        getUser: () =>
          Promise.resolve({
            data: { user: signedIn ? { id: signedIn, email: 'admin@example.com' } : null },
          }),
      },
    }),
}));
vi.mock('@/lib/notifications/postmark', () => ({ sendOnStream }));

const { POST } = await import('./route');
const post = (body: object) =>
  POST(
    new NextRequest('http://localhost/api/admin/emails', {
      method: 'POST',
      body: JSON.stringify(body),
    })
  );

const issue = nextIssueDate();
const titles = async () => (await loadThursdayIssue(issue)).picks.map(({ event }) => event.title);

describe('the next Thursday email', () => {
  let ids: Record<string, string>;

  beforeEach(async () => {
    process.env.SUPER_ADMIN = ADMIN;
    process.env.POSTMARK_API_KEY = 'test-key';
    process.env.POSTMARK_FROM_EMAIL = 'hello@example.com';
    process.env.POSTMARK_BROADCAST_STREAM = 'alerts';
    process.env.EMAIL_POSTAL_ADDRESS = '1 Example St, Asheville, NC';
    signedIn = ADMIN;
    sendOnStream.mockReset().mockResolvedValue('sent');
    await db.execute(sql`TRUNCATE events, season_picks, email_subscribers CASCADE`);
    const rows = await db
      .insert(events)
      .values(
        ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf'].map((title, i) => ({
          sourceId: title,
          source: 'AVL_TODAY',
          title,
          description: `${title}: what happens, who it is for and what to bring, in the listing’s own words.`,
          startDate: parseAsEastern(addDaysToDateString(issue, 2), '19:00:00'),
          location: `${title} Hall, ${i + 1} Main St, Asheville, NC`,
          url: `https://example.com/${title}`,
          tags: [],
          score: 20 - i,
          scoreAshevilleWeird: 5,
          scoreSocial: 5,
        }))
      )
      .returning({ id: events.id, title: events.title });
    ids = Object.fromEntries(rows.map(({ id, title }) => [title, id]));
  });

  it('is for admins only', async () => {
    signedIn = null;
    expect((await post({ action: 'test' })).status).toBe(401);
    signedIn = VISITOR;
    expect((await post({ action: 'test' })).status).toBe(403);
    expect((await post({ action: 'drop', issue, eventId: ids.Alpha })).status).toBe(403);
    expect(await titles()).toContain('Alpha');
    expect(sendOnStream).not.toHaveBeenCalled();
  });

  it('replaces a dropped pick with the next event, and can put it back', async () => {
    const before = await titles();
    expect(before).toHaveLength(6);
    expect(before).not.toContain('Golf');
    expect((await post({ action: 'drop', issue, eventId: ids.Alpha })).status).toBe(200);
    const after = await titles();
    expect(after).toHaveLength(6);
    expect(after).toContain('Golf');
    expect(after).not.toContain('Alpha');
    expect((await loadThursdayIssue(issue)).dropped).toEqual([{ id: ids.Alpha, title: 'Alpha' }]);
    await post({ action: 'restore', issue, eventId: ids.Alpha });
    expect(await titles()).toEqual(before);
  });

  it('refuses a change to an issue that has gone out', async () => {
    const past = addDaysToDateString(issue, -7);
    expect((await post({ action: 'drop', issue: past, eventId: ids.Alpha })).status).toBe(409);
  });

  it('sends the admin asking a test like the real one, and only once emails are set up', async () => {
    expect((await post({ action: 'test' })).status).toBe(200);
    expect(sendOnStream).toHaveBeenCalledOnce();
    const [sent] = sendOnStream.mock.calls[0] as [{ subject: string }];
    expect(sent).toMatchObject({
      to: 'admin@example.com',
      stream: 'alerts',
      headers: {
        // Nobody's token, so using it stops nobody's emails
        'List-Unsubscribe': '<https://www.avlgo.com/api/emails/unsubscribe?t=test>',
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });
    expect(sent.subject).toMatch(/^\[Test\] Things to do on Fri, Sat, and Sun \(/);
    process.env.EMAIL_POSTAL_ADDRESS = '';
    expect((await post({ action: 'test' })).status).toBe(409);
    expect(sendOnStream).toHaveBeenCalledOnce();
  });
});
