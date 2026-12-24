import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DbEvent } from '@/lib/db/queries/events';
import type { AlertEvent } from './match';
import type { ThursdayPick } from './picks';
import { confirmationEmail, digestEmail } from './templates';

const TOKEN = 'T'.repeat(43);
const event = (overrides: Partial<AlertEvent> = {}): AlertEvent => ({
  id: 'abcdef12-0000-4000-8000-000000000000',
  title: 'Quiz Night',
  organizer: 'Quiz Co',
  location: 'The Grey Eagle, 185 Clingman Ave, Asheville, NC',
  startDate: new Date('2027-01-15T00:00:00Z'),
  createdAt: new Date('2027-01-05T00:00:00Z'),
  description: 'Teams of six.',
  aiSummary: null,
  source: 'AVL_TODAY',
  zip: '28801',
  price: '$10',
  imageUrl: null,
  tags: ['Trivia'],
  timeUnknown: false,
  score: 10,
  ...overrides,
});
const alertFor = (shown: AlertEvent, otherDates: AlertEvent[] = []) =>
  digestEmail(
    {
      thursday: [],
      sections: [
        { label: 'Trivia', events: [{ event: shown, otherDates }], more: 0, path: '/events' },
      ],
      total: 1,
      top30: [],
      wholeTop30: false,
    },
    TOKEN
  );
/** The pictures' addresses, without the logo's. */
const pictures = (html: string) =>
  [...html.matchAll(/<img src="([^"]+)"/g)].map(([, src]) => src).slice(1);

beforeEach(() => {
  vi.stubEnv('EMAIL_POSTAL_ADDRESS', '1 Example St, Asheville, NC');
});

describe('an alert email', () => {
  it('shows only pictures a mail app can load', () => {
    const ours = 'https://www.avlgo.com/asheville-default.jpg';
    for (const [imageUrl, shown] of [
      ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/a.jpg'],
      ['//cdn.example.com/a.jpg', 'https://cdn.example.com/a.jpg'],
      ['data:image/png;base64,AAAA', ours],
      ['https://mountainx.com/wp-content/a.jpg', ours],
      [null, ours],
    ]) {
      expect(pictures(alertFor(event({ imageUrl })).htmlBody), String(imageUrl)).toEqual([shown]);
    }
  });

  it('keeps the street address of an event listed without a venue', () => {
    const shown = (location: string, organizer: string | null) =>
      alertFor(event({ location, organizer })).textBody;
    const address = '123 Main St, Asheville, NC';
    expect(shown(address, 'Local Arts Club')).toContain('Local Arts Club (123 Main St)');
    expect(shown(address, null)).toMatch(/· 123 Main St(?! \()/);
    expect(shown('27 Club, 180 Patton Ave, Asheville, NC', 'Someone')).toContain('· 27 Club ·');
  });

  it('counts the other dates of a series', () => {
    const dates = (count: number) => Array.from({ length: count }, () => event());
    expect(alertFor(event(), dates(3)).textBody).toContain('Also Jan 14, Jan 14, Jan 14\n');
    expect(alertFor(event(), dates(4)).textBody).toContain('Jan 14 and 1 more date\n');
    expect(alertFor(event(), dates(5)).textBody).toContain('Jan 14 and 2 more dates\n');
  });

  it('has the address the law asks for, and links written as HTML wants them', () => {
    const { htmlBody } = alertFor(event());
    expect(htmlBody).toContain('AVL GO, 1 Example St, Asheville, NC');
    expect(htmlBody).toContain(`/emails/manage?t=${TOKEN}&amp;stop=1"`);
    expect(htmlBody).not.toMatch(/href="[^"]*&(?!amp;)/);
  });

  const top30Email = (places: Record<string, number>, wholeTop30: boolean) => {
    const top30 = Object.entries(places).map(([title, rank]) => ({
      event: event({ title }),
      rank,
    }));
    return digestEmail({ thursday: [], sections: [], total: 0, top30, wholeTop30 }, TOKEN);
  };

  it('shows the whole Top 30 the first time', () => {
    const email = top30Email({ One: 1, Two: 2, Three: 3, Four: 4 }, true);
    expect(email.subject).toBe('This week’s Top 4 in Asheville');
    expect(email.htmlBody).toContain('overflow: hidden;">One, Two, Three</div>');
    expect(email.textBody).toMatch(/^THIS WEEK’S TOP 4\n\n1\. One\n/);
    expect(email.textBody).not.toContain('See the whole Top 30');
  });

  it('shows what is new in the Top 30 after that, by its place in the list', () => {
    const email = top30Email({ Two: 2, Nine: 9 }, false);
    expect(email.subject).toBe('2 new events in the Top 30');
    expect(email.textBody).toMatch(/^NEW IN THE TOP 30\n\n#2 Two\n[^]*\n#9 Nine\n/);
    expect(email.textBody).toContain('See the whole Top 30: https://www.avlgo.com/events/top30');
    expect(top30Email({ Nine: 9 }, false).subject).toBe('New in the Top 30: Nine');
  });
});

describe('the Thursday email', () => {
  const picks = (days: number[], perDay: number): ThursdayPick[] =>
    days.flatMap((day) =>
      Array.from({ length: perDay }, (_, i) => ({
        event: event({
          title: `Day ${day} no. ${i}`,
          startDate: new Date(Date.UTC(2027, 0, day, 23)),
        }) as DbEvent,
        list: (['overall', 'weird', 'social'] as const)[Math.floor(i / 2)],
        free: false,
        goodAlone: false,
      }))
    );
  const email = (thursday: ThursdayPick[]) =>
    digestEmail({ thursday, sections: [], total: 0, top30: [], wholeTop30: false }, TOKEN);

  it('goes by day, and says six only when every day has six', () => {
    const { subject, textBody } = email(picks([8, 9, 10], 6));
    expect(subject).toBe('6 things to do on Fri, Sat, and Sun (Jan 8-10)');
    expect(textBody.split('\n')[0]).toBe('6 THINGS TO DO ON FRI, SAT, AND SUN');
    expect(textBody.match(/^(?:FRI|SATUR|SUN)DAY, JAN \d+$/gm)).toEqual([
      'FRIDAY, JAN 8',
      'SATURDAY, JAN 9',
      'SUNDAY, JAN 10',
    ]);
    expect(email(picks([8, 9, 10], 5)).subject).toBe(
      'Things to do on Fri, Sat, and Sun (Jan 8-10)'
    );
    expect(email(picks([8, 9], 6)).subject).toBe('Things to do on Fri, Sat, and Sun (Jan 8-9)');
    expect(email(picks([29, 30, 31 + 7], 6)).subject).toContain('(Jan 29-Feb 7)');
  });

  it('has a header over each list’s picks, every day', () => {
    const { textBody, htmlBody } = email(picks([8, 9, 10], 6));
    const lines = textBody
      .split('\n')
      .filter((line) => /^(?:Top .*:|.*DAY, JAN.*|Day \d.*)$/.test(line));
    expect(lines.slice(0, 10)).toEqual([
      'FRIDAY, JAN 8',
      'Top rated:',
      'Day 8 no. 0',
      'Day 8 no. 1',
      'Top AVL weird:',
      'Day 8 no. 2',
      'Day 8 no. 3',
      'Top social:',
      'Day 8 no. 4',
      'Day 8 no. 5',
    ]);
    expect([...htmlBody.matchAll(/<h3 [^>]*>([^<]+)</g)].map(([, title]) => title)).toEqual(
      [8, 9, 10].flatMap(() => ['Top rated', 'Top AVL weird', 'Top social'])
    );
    // A day without a list's picks doesn't have its header
    expect(email(picks([8, 9], 4)).htmlBody).not.toContain('Top social');
  });

  it('puts what an event is about under the picture, and nothing when its listing doesn’t say', () => {
    expect(alertFor(event()).htmlBody).toMatch(
      /<\/td><\/tr><tr><td colspan="2"[^>]*><p [^>]*>Teams of six\.<\/p><\/td><\/tr><\/table>/
    );
    const bare = alertFor(event({ description: ' ', aiSummary: 'Probably a quiz.' }));
    expect(bare.htmlBody).not.toContain('Probably');
    expect(bare.htmlBody).not.toContain('colspan');
  });
});

describe('the confirmation email', () => {
  const email = (waiting: number) =>
    confirmationEmail({ token: TOKEN, at: new Date(1_800_000_000_000), waiting, full: false });

  it('says how many were asked for, and links to the page that shows them', () => {
    expect(email(1).textBody).toContain('You asked AVL GO for an email alert.');
    expect(email(3).textBody).toContain('You asked AVL GO for 3 email alerts.');
    expect(email(3).textBody).toContain(`/emails/manage?t=${TOKEN}&confirm=1800000000000`);
    expect(email(3).htmlBody).toContain(`/emails/manage?t=${TOKEN}&amp;confirm=1800000000000"`);
  });
});
