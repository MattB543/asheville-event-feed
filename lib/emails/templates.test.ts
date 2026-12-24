import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AlertEvent } from './match';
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

  it('previews the Top 30 when that is all there is', () => {
    const titles = ['One', 'Two', 'Three', 'Four'];
    const top30 = titles.map((title) => event({ title }));
    const { htmlBody } = digestEmail({ thursday: [], sections: [], total: 0, top30 }, TOKEN);
    expect(htmlBody).toContain('overflow: hidden;">One, Two, Three</div>');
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
