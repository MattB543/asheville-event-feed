import { describe, expect, it } from 'vitest';
import { readElfsight, readIcs, readTribe, type IcsEntry } from './calendarFeeds';

const range = { today: '2026-12-20', until: '2027-02-18' };

/** A feed of events, each given as its lines without the BEGIN/END. */
function feed(...events: string[][]): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...events.flatMap((lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT']),
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

const summary = (entries: IcsEntry[]) =>
  entries.map(({ date, start, end, title }) => `${date} ${start}-${end} ${title}`).sort();

describe('readIcs', () => {
  it('converts UTC to the Eastern day and clock', async () => {
    const ics = feed(
      ['UID:a', 'DTSTART:20261221T210000Z', 'DTEND:20261222T010000Z', 'SUMMARY:Delish'],
      // 11:30 PM on the 22nd in Asheville
      ['UID:b', 'DTSTART:20261223T043000Z', 'DTEND:20261223T053000Z', 'SUMMARY:Late Truck']
    );
    expect(summary(await readIcs(ics, range))).toEqual([
      '2026-12-21 16:00-20:00 Delish',
      '2026-12-22 23:30-00:30 Late Truck',
    ]);
  });

  it('repeats a series with its skipped, moved and replaced dates', async () => {
    const eastern = (name: string, stamp: string) => `${name};TZID=America/New_York:${stamp}`;
    const ics = feed(
      [
        'UID:taco',
        eastern('DTSTART', '20261215T160000'),
        eastern('DTEND', '20261215T200000'),
        'RRULE:FREQ=WEEKLY;UNTIL=20270113T045959Z;BYDAY=TU',
        eastern('EXDATE', '20270112T160000'),
        'SUMMARY:Food Truck: Taco Bus',
      ],
      [
        'UID:taco',
        eastern('RECURRENCE-ID', '20261229T160000'),
        eastern('DTSTART', '20261230T120000'),
        eastern('DTEND', '20261230T140000'),
        'SUMMARY:Food Truck: Never Blue',
      ]
    );
    expect(summary(await readIcs(ics, range))).toEqual([
      '2026-12-22 16:00-20:00 Food Truck: Taco Bus',
      '2026-12-30 12:00-14:00 Food Truck: Never Blue',
      '2027-01-05 16:00-20:00 Food Truck: Taco Bus',
    ]);
  });

  it('keeps a booking over a blank all-day series, even one that replaces a date in 1969', async () => {
    const ics = feed(
      [
        'UID:blank',
        'DTSTART;VALUE=DATE:20261219',
        'DTEND;VALUE=DATE:20261220',
        'RRULE:FREQ=WEEKLY;COUNT=3;BYDAY=SA',
        'SUMMARY:Food Truck: ',
      ],
      [
        'UID:blank',
        'RECURRENCE-ID;VALUE=DATE:19691231',
        'DTSTART:20261226T170000Z',
        'DTEND:20261227T010000Z',
        'SUMMARY:Food Truck: Never Blue',
      ],
      [
        'UID:blank',
        'RECURRENCE-ID;VALUE=DATE:20270102',
        'DTSTART;VALUE=DATE:20270102',
        'DTEND;VALUE=DATE:20270103',
        'SUMMARY:Food Truck: Beefie Boys',
      ]
    );
    expect(summary(await readIcs(ics, range))).toEqual([
      '2026-12-26 12:00-20:00 Food Truck: Never Blue',
      '2026-12-26 null-null Food Truck:',
      '2027-01-02 null-null Food Truck: Beefie Boys',
    ]);
  });

  it('keeps an all-day series all day, and to its last date, when the clocks change', async () => {
    const ics = feed([
      'UID:a',
      'DTSTART;VALUE=DATE:20270313',
      'DTEND;VALUE=DATE:20270314',
      'RRULE:FREQ=WEEKLY;UNTIL=20270327;BYDAY=SA',
      'SUMMARY:Food Truck: Munchy’s',
    ]);
    const march = { today: '2027-03-01', until: '2027-04-30' };
    expect(summary(await readIcs(ics, march))).toEqual([
      '2027-03-13 null-null Food Truck: Munchy’s',
      '2027-03-20 null-null Food Truck: Munchy’s',
      '2027-03-27 null-null Food Truck: Munchy’s',
    ]);
  });

  it('skips every cancelled date of an all-day series, and gives it no hours without an end', async () => {
    const ics = feed([
      'UID:a',
      'DTSTART;VALUE=DATE:20261222',
      'RRULE:FREQ=WEEKLY;UNTIL=20270112;BYDAY=TU',
      'EXDATE;VALUE=DATE:20261229,20270105',
      'SUMMARY:X',
    ]);
    expect(summary(await readIcs(ics, range))).toEqual([
      '2026-12-22 null-null X',
      '2027-01-12 null-null X',
    ]);
  });

  it('gives a start alone to an entry with no length', async () => {
    const ics = feed(['UID:a', 'DTSTART:20261221T210000Z', 'DTEND:20261221T210000Z', 'SUMMARY:X']);
    expect(summary(await readIcs(ics, range))).toEqual(['2026-12-21 16:00-null X']);
  });

  it('leaves out cancelled entries', async () => {
    const at = ['DTSTART:20261221T210000Z', 'DTEND:20261222T010000Z'];
    const ics = feed(
      ['UID:a', ...at, 'STATUS:CANCELLED', 'SUMMARY:Food Truck: Gone'],
      ['UID:c', ...at, 'SUMMARY:Food Truck: Here']
    );
    expect(summary(await readIcs(ics, range))).toEqual(['2026-12-21 16:00-20:00 Food Truck: Here']);
  });

  it('is empty for an empty calendar and throws on anything else', async () => {
    expect(await readIcs(feed(), range)).toEqual([]);
    await expect(readIcs('<html>Sign in</html>', range)).rejects.toThrow('iCal');
    await expect(readIcs(feed().slice(0, 30), range)).rejects.toThrow('iCal');
  });
});

describe('readTribe', () => {
  const event = (title: string, category: string) => ({
    title,
    url: 'https://example.com/e',
    start_date: '2026-12-21 12:00:00',
    end_date: '2026-12-21 20:00:00',
    categories: [{ name: category }],
  });

  it('keeps the food trucks, on the clock they were entered in', () => {
    const events = [
      event('Cecilia&#8217;s Kitchen', 'Food Truck'),
      event('3 Eggs Cakery', 'Food Truck'),
      event('Trivia', 'Weekly Events'),
    ];
    expect(readTribe({ events, total_pages: 1 }, /3 eggs/i)).toEqual([
      {
        truckName: 'Cecilia&#8217;s Kitchen',
        date: '2026-12-21',
        start: '12:00',
        end: '20:00',
        url: 'https://example.com/e',
      },
    ]);
  });

  it('throws when the response is not a list of events', () => {
    expect(() => readTribe({ code: 'rest_no_route' } as never)).toThrow('events list');
  });
});

describe('readElfsight', () => {
  it('reads timed and all-day entries', () => {
    const payload = [
      {
        name: 'HAPPY BELLY ',
        start: { date: null, dateTime: '2026-12-23T01:00:00Z' },
        end: { date: null, dateTime: '2026-12-22T21:30:00-05:00' },
      },
      { name: 'MEHFIL', start: { date: '2026-12-28', dateTime: null }, end: null },
    ];
    expect(readElfsight({ payload })).toEqual([
      { truckName: 'HAPPY BELLY ', date: '2026-12-22', start: '20:00', end: '21:30' },
      { truckName: 'MEHFIL', date: '2026-12-28', start: null, end: null },
    ]);
    expect(() => readElfsight({})).toThrow('events list');
  });
});
