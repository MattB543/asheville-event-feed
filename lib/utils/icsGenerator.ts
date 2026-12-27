import { calendarDay } from './timezone';
/**
 * ICS (iCalendar) File Generator
 *
 * Generates .ics files for "Add to Calendar" functionality.
 * Works with Apple Calendar, Outlook, and most other calendar apps.
 *
 * @see https://icalendar.org/iCalendar-RFC-5545/
 */

import { calendarDetails } from '@/lib/utils/calendarDetails';
import { generateEventUrl } from '@/lib/utils/slugify';

function dateLines(start: Date, end: Date, timeUnknown?: boolean | null) {
  return timeUnknown
    ? ['DTSTART;VALUE=DATE:' + calendarDay(start), 'DTEND;VALUE=DATE:' + calendarDay(start, true)]
    : ['DTSTART:' + formatICSDate(start), 'DTEND:' + formatICSDate(end)];
}

interface ICSEventParams {
  title: string;
  startDate: Date;
  timeUnknown?: boolean | null;
  endDate?: Date;
  description?: string | null;
  location?: string | null;
  url?: string;
  /** The event's page on AVL GO, linked from the entry */
  pageUrl?: string;
}

/**
 * Escape special characters for ICS format
 * Per RFC 5545, backslash, semicolon, comma, and newlines need escaping
 */
function escapeICSText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

/**
 * Format date for ICS (YYYYMMDDTHHMMSS format in UTC)
 */
function formatICSDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  const seconds = String(date.getUTCSeconds()).padStart(2, '0');
  return `${year}${month}${day}T${hours}${minutes}${seconds}Z`;
}

/**
 * Generate a unique ID for the event
 */
function generateUID(): string {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(2, 11);
  return `${timestamp}-${random}@ashevilleeventfeed.com`;
}

/**
 * Add hours to a date
 */
function addHours(date: Date, hours: number): Date {
  return new Date(date.getTime() + hours * 60 * 60 * 1000);
}

/**
 * Generate ICS file content for an event
 */
export function generateICSContent(params: ICSEventParams): string {
  const startDate =
    params.startDate instanceof Date ? params.startDate : new Date(params.startDate);

  const endDate = params.endDate
    ? params.endDate instanceof Date
      ? params.endDate
      : new Date(params.endDate)
    : addHours(startDate, 2); // Default 2 hour duration

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Asheville Event Feed//ashevilleeventfeed.com//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${generateUID()}`,
    `DTSTAMP:${formatICSDate(new Date())}`,
    ...dateLines(startDate, endDate, params.timeUnknown),
    `SUMMARY:${escapeICSText(params.title)}`,
  ];

  const details = calendarDetails(params.description, params.pageUrl);
  if (details) {
    lines.push(`DESCRIPTION:${escapeICSText(details)}`);
  }

  if (params.location) {
    lines.push(`LOCATION:${escapeICSText(params.location)}`);
  }

  if (params.url) {
    lines.push(`URL:${params.url}`);
  }

  lines.push('END:VEVENT', 'END:VCALENDAR');

  // ICS files use CRLF line endings
  return lines.join('\r\n');
}

/**
 * Generate ICS content for an event object (convenience wrapper)
 */
export function generateICSForEvent(event: {
  title: string;
  startDate: Date;
  timeUnknown?: boolean | null;
  description?: string | null;
  location?: string | null;
  url?: string;
  pageUrl?: string;
}): string {
  return generateICSContent({
    title: event.title,
    startDate: event.startDate,
    timeUnknown: event.timeUnknown,
    description: event.description,
    location: event.location,
    url: event.url,
    pageUrl: event.pageUrl,
  });
}

/**
 * Download ICS file in the browser
 */
export function downloadICSFile(icsContent: string, filename: string): void {
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.ics') ? filename : `${filename}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  // Clean up the URL object
  URL.revokeObjectURL(url);
}

/**
 * Download an event as an ICS file (convenience function)
 */
export function downloadEventAsICS(event: {
  title: string;
  startDate: Date;
  timeUnknown?: boolean | null;
  description?: string | null;
  location?: string | null;
  url?: string;
  pageUrl?: string;
}): void {
  const icsContent = generateICSForEvent(event);
  // Create safe filename from title
  const safeTitle = event.title
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 50);
  downloadICSFile(icsContent, `${safeTitle}.ics`);
}

/**
 * Generate ICS calendar feed for Top 30 events
 * Designed for calendar subscription (auto-updating feed)
 */
export function generateTop30ICS(
  events: Array<{
    id: string;
    title: string;
    startDate: Date;
    timeUnknown?: boolean | null;
    location?: string | null;
    aiSummary?: string | null;
    url: string;
  }>
): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AVL GO//avlgo.com//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:AVL GO: Top 30 Asheville',
    'X-WR-TIMEZONE:America/New_York',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];

  // Generate VEVENT for each event
  for (const event of events) {
    const startDate = event.startDate instanceof Date ? event.startDate : new Date(event.startDate);
    const endDate = addHours(startDate, 2); // Default 2-hour duration

    // Generate AVL GO event URL
    const eventUrl = generateEventUrl(event.title, startDate, event.id);

    // Build description with AI summary and event link
    let description = '';
    if (event.aiSummary) {
      description = event.aiSummary;
    }
    description += `\n\nView on AVL GO: ${eventUrl}`;

    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.id}@avlgo.com`,
      `DTSTAMP:${formatICSDate(new Date())}`,
      ...dateLines(startDate, endDate, event.timeUnknown),
      `SUMMARY:${escapeICSText(`★ ${event.title}`)}`,
      `DESCRIPTION:${escapeICSText(description.trim())}`,
      `LOCATION:${escapeICSText(event.location || 'Asheville, NC')}`,
      `URL:${eventUrl}`,
      ...(event.timeUnknown
        ? []
        : [
            // 24-hour reminder
            'BEGIN:VALARM',
            'ACTION:DISPLAY',
            `DESCRIPTION:${escapeICSText(`In 24 hrs: ${event.title} (from AVL GO)`)}`,
            'TRIGGER:-P1D',
            'END:VALARM',
            // 1-hour reminder
            'BEGIN:VALARM',
            'ACTION:DISPLAY',
            `DESCRIPTION:${escapeICSText(`In 1 hr: ${event.title} (from AVL GO)`)}`,
            'TRIGGER:-PT1H',
            'END:VALARM',
          ]),
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR');

  // ICS files use CRLF line endings
  return lines.join('\r\n');
}
