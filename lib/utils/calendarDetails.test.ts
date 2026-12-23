import { describe, expect, it } from 'vitest';
import { generateCalendarUrlForEvent } from './googleCalendar';
import { generateICSForEvent } from './icsGenerator';

const PAGE = 'https://www.avlgo.com/events/sample-2026-12-31-abc123';
const event = {
  title: 'Sample',
  startDate: new Date('2026-12-31T23:00:00Z'),
  description: 'x'.repeat(2000),
  url: 'https://venue.example/sample',
  pageUrl: PAGE,
};

describe('calendar entries link back to AVL GO', () => {
  it('in Google Calendar, however long the description is', () => {
    const details = new URL(generateCalendarUrlForEvent(event)).searchParams.get('details');
    expect(details).toContain(`On AVL GO: ${PAGE}`);
    expect(details).toContain('/events/top30');
    expect(details).toContain('x'.repeat(500));
    expect(details).not.toContain('x'.repeat(501));
  });

  it('in the .ics file, keeping the source as its URL', () => {
    const ics = generateICSForEvent(event);
    expect(ics).toContain(`On AVL GO: ${PAGE}\\nMore events:`);
    expect(ics).toContain('URL:https://venue.example/sample');
  });

  it('with no description at all', () => {
    const ics = generateICSForEvent({ ...event, description: null });
    expect(ics).toContain(`DESCRIPTION:On AVL GO: ${PAGE}`);
  });
});
