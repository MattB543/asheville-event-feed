import { NextResponse } from 'next/server';
import { calendarFile, dateEvent } from '@/app/api/camps/ics';
import { calendarText, campDates, type CampDate } from '@/lib/camps/dates';
import { listLiveCamps } from '@/lib/db/queries/camps';
import { SITE_URL } from '@/lib/seo/site';

export const maxDuration = 30;

/**
 * GET /api/camps/dates: every date on /camps/dates as a calendar to subscribe to, so a date posted
 * later reaches it on its own. `?id=` downloads one date. A month with no day is never an event.
 */
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('id');
  try {
    const now = new Date();
    const isDay = (row: CampDate) => row.date !== null && !row.month;
    const rows = campDates(await listLiveCamps(), now).ahead.filter(
      (row) => isDay(row) && (!id || row.id === id)
    );
    if (id && rows.length === 0) {
      return NextResponse.json({ error: 'That date has passed or changed' }, { status: 404 });
    }
    const events = rows.map((row) =>
      dateEvent(
        {
          // The day is in it: a date that moves is a new event, with its own alarms
          uid: `camp-date-${row.id}-${row.date}@avlgo.com`,
          ...calendarText(row),
          url: `${SITE_URL}/camps/dates`,
          date: row.date!,
        },
        row.time,
        now
      )
    );
    return new NextResponse(
      calendarFile('Camp sign-up dates (AVL GO)', events, id ? undefined : 'PT12H'),
      {
        headers: {
          'Content-Type': 'text/calendar; charset=utf-8',
          'Content-Disposition': `${id ? 'attachment' : 'inline'}; filename="camp-sign-up-dates.ics"`,
          'Cache-Control': 'public, max-age=900, s-maxage=900',
          'X-Robots-Tag': 'noindex',
        },
      }
    );
  } catch (error) {
    console.error('[Camps] Dates calendar failed:', error);
    return NextResponse.json({ error: 'Could not build the calendar' }, { status: 500 });
  }
}
