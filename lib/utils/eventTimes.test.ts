import { expect, it } from 'vitest';
import { parseSubmittedDate } from './timezone';
import { extractTimeFromText } from './parsers';
import { generateCalendarUrlForEvent } from './googleCalendar';
import { generateICSForEvent, generateTop30ICS } from './icsGenerator';
import { harrahsTiming } from '../scrapers/harrahs';
import { expandCalendar } from '../scrapers/icalendar';

it('interprets submissions in Asheville, preserving API offsets', () => {
  expect(parseSubmittedDate('2026-12-27T19:00:00').toISOString()).toBe('2026-12-28T00:00:00.000Z');
  expect(parseSubmittedDate('2026-07-11T19:00').toISOString()).toBe('2026-07-11T23:00:00.000Z');
  expect(parseSubmittedDate('2026-07-11T19:00:00+02:00').toISOString()).toBe(
    '2026-07-11T17:00:00.000Z'
  );
  expect(parseSubmittedDate('2026-03-08T02:30:00').getTime()).toBeNaN();
  expect(parseSubmittedDate('2026-13-10T12:00:00').getTime()).toBeNaN();
});
it('uses explicit instants for timed events and calendar dates without alarms for unknown times', () => {
  const event = {
    id: 'x',
    title: 'Test',
    url: 'https://example.org',
    startDate: new Date('2026-12-28T00:00Z'),
  };
  const dates = (unknown: boolean) =>
    new URL(generateCalendarUrlForEvent({ ...event, timeUnknown: unknown })).searchParams.get(
      'dates'
    );
  expect(dates(false)).toBe('20261228T000000Z/20261228T020000Z');
  expect(dates(true)).toBe('20261227/20261228');
  const unknown = { ...event, timeUnknown: true };
  for (const data of [generateICSForEvent(unknown), generateTop30ICS([unknown])]) {
    expect(data).toContain('DTSTART;VALUE=DATE:20261227');
    expect(data).toContain('DTEND;VALUE=DATE:20261228');
    expect(data).not.toContain('VALARM');
  }
  expect(generateTop30ICS([event])).toContain('VALARM');
});
it('respects the venue show time over doors and midnight placeholders', () => {
  const base = 'dates=20261231T000000/20261231T000000';
  expect(
    harrahsTiming(base + ' DOORS 7:00 pm EVENT TIME(S) 8:00 pm')?.startDate.toISOString()
  ).toBe('2027-01-01T01:00:00.000Z');
  expect(harrahsTiming(base + ' DOORS 7:00am Daily')?.timeUnknown).toBe(true);
  expect(harrahsTiming('dates=20261231T170000Z')?.startDate.toISOString()).toBe(
    '2026-12-31T17:00:00.000Z'
  );
  expect(extractTimeFromText('Doors: 7:30 pm')).toMatchObject({ hour: 19, minute: 30 });
});
it('opts into date-only recurrence without shifting dates or ignoring exclusions', async () => {
  const cal = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:day',
    'DTSTART;VALUE=DATE:20270312',
    'RRULE:FREQ=DAILY;COUNT=4',
    'EXDATE;VALUE=DATE:20270313',
    'SUMMARY:Demo',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const from = new Date('2027-03-11T00:00Z'),
    to = new Date('2027-03-19T00:00Z');
  expect(await expandCalendar(cal, from, to)).toEqual([]);
  const found = await expandCalendar(cal, from, to, { includeAllDay: true });
  expect(found.map((x) => x.startDate.toISOString())).toEqual([
    '2027-03-12T05:00:00.000Z',
    '2027-03-14T05:00:00.000Z',
    '2027-03-15T04:00:00.000Z',
  ]);
});

it('keeps the local show date when the calendar uses UTC, with or without a placeholder', () => {
  expect(
    harrahsTiming(
      'dates=20270101T010000Z/20270101T030000Z EVENT TIME(S) 8 PM'
    )?.startDate.toISOString()
  ).toBe('2027-01-01T01:00:00.000Z');
  expect(harrahsTiming('dates=20270101T050000Z')?.timeUnknown).toBe(true);
  expect(harrahsTiming('dates=20270101T000000Z/20270101T000000Z')?.timeUnknown).toBe(true);
  expect(harrahsTiming('dates=20270101T000000Z/20270101T020000Z')?.timeUnknown).toBe(false);
});
it('supports venue cancellation updates and date-only exclusions on timed series', async () => {
  const cal = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:series',
    'DTSTART:20270101T170000Z',
    'RRULE:FREQ=DAILY;COUNT=3',
    'EXDATE;VALUE=DATE:20270102',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:gone',
    'DTSTART:20270104T170000Z',
    'STATUS:CANCELLED',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const from = new Date('2026-12-29Z'),
    to = new Date('2027-01-09Z');
  const dates = await expandCalendar(cal, from, to);
  expect(dates.map((d) => d.id)).toEqual(['series-2027-01-01', 'series-2027-01-03']);
  expect(
    (await expandCalendar(cal, from, to, { includeCancelled: true })).at(-1)?.entry.status
  ).toBe('CANCELLED');
});
