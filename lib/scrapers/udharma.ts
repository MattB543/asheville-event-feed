import { pairedListings } from './pairedListings';
import { type ScrapedEvent } from './types';
import { fetchWithRetry } from '@/lib/utils/retry';
import { expandCalendar } from './icalendar';
import { stripHtml } from '@/lib/utils/parsers';
import { debugSave } from './base';

// Squarespace API types
interface SquarespaceEvent {
  id: string;
  title: string;
  urlId: string;
  startDate: number; // Unix timestamp in milliseconds
  endDate: number;
  excerpt?: string;
  body?: string;
  assetUrl?: string;
  fullUrl: string;
}

interface SquarespaceCollectionResponse {
  collection: {
    id: string;
    title: string;
    itemCount: number;
  };
  past?: SquarespaceEvent[];
  upcoming?: SquarespaceEvent[];
  items?: SquarespaceEvent[];
}

interface SquarespaceEventDetail {
  body?: string;
}

const BASE_URL = 'https://www.udharmanc.com';
const SPECIAL_EVENTS_URL = `${BASE_URL}/events?format=json`;
const GOOGLE_CALENDAR_URL =
  'https://calendar.google.com/calendar/ical/info%40udharmanc.com/public/basic.ics';

const API_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json',
  'Accept-Language': 'en-US,en;q=0.9',
};

// Events to exclude (private/internal meetings, open hours)
const EXCLUDED_TITLES = [
  'private meeting',
  'private event',
  'staff meeting',
  'board meeting',
  'regular open hours',
  'open hours',
];

// Default image for Urban Dharma events
const DEFAULT_IMAGE_URL = '/urban_dharma.jpg';

// Check if event should be excluded
function shouldExclude(title: string): boolean {
  const lowerTitle = title.toLowerCase();
  return EXCLUDED_TITLES.some((excluded) => lowerTitle.includes(excluded));
}

// Scrape special events from Squarespace API
async function scrapeSpecialEvents(): Promise<ScrapedEvent[]> {
  console.log('[UDharma] Fetching special events from Squarespace...');

  try {
    const response = await fetchWithRetry(
      SPECIAL_EVENTS_URL,
      { headers: API_HEADERS, cache: 'no-store' },
      { maxRetries: 3, baseDelay: 1000 }
    );

    const data = (await response.json()) as SquarespaceCollectionResponse;
    await debugSave('01-squarespace-response.json', data);

    const allRawEvents: SquarespaceEvent[] = [
      ...(data.past || []),
      ...(data.upcoming || []),
      ...(data.items || []),
    ];

    console.log(`[UDharma] Found ${allRawEvents.length} raw special events`);

    const now = Date.now();
    const futureEvents = allRawEvents.filter((ev) => ev.startDate > now);
    console.log(`[UDharma] ${futureEvents.length} future special events`);

    const events: ScrapedEvent[] = [];
    for (const rawEvent of futureEvents) {
      try {
        const eventUrl = `${BASE_URL}${rawEvent.fullUrl}?format=json`;
        const eventResponse = await fetchWithRetry(
          eventUrl,
          { headers: API_HEADERS, cache: 'no-store' },
          { maxRetries: 2, baseDelay: 500 }
        );
        const eventData = (await eventResponse.json()) as SquarespaceEventDetail;

        const fullBody = eventData.body || rawEvent.excerpt || '';
        const description = stripHtml(fullBody);

        events.push(formatSquarespaceEvent(rawEvent, description));
        await new Promise((r) => setTimeout(r, 200));
      } catch {
        console.warn(`[UDharma] Failed to fetch details for "${rawEvent.title}"`);
        const description = rawEvent.excerpt ? stripHtml(rawEvent.excerpt) : '';
        events.push(formatSquarespaceEvent(rawEvent, description));
      }
    }

    return events;
  } catch (error) {
    console.error('[UDharma] Special events scrape failed:', error);
    throw error;
  }
}

function formatSquarespaceEvent(rawEvent: SquarespaceEvent, description: string): ScrapedEvent {
  return {
    sourceId: `udharma-sq-${rawEvent.id}`,
    source: 'UDHARMA',
    title: rawEvent.title,
    description: description || undefined,
    startDate: new Date(rawEvent.startDate),
    location: 'Urban Dharma, 697 Haywood Rd, Asheville, NC',
    zip: '28806',
    organizer: 'Urban Dharma',
    price: 'Free',
    url: `${BASE_URL}${rawEvent.fullUrl}`,
    imageUrl: rawEvent.assetUrl || DEFAULT_IMAGE_URL,
  };
}

// Scrape recurring events from Google Calendar
async function scrapeGoogleCalendarEvents(): Promise<ScrapedEvent[]> {
  console.log('[UDharma] Fetching events from Google Calendar...');

  try {
    // Fetch iCal feed (retried, with a per-attempt deadline)
    const response = await fetchWithRetry(
      GOOGLE_CALENDAR_URL,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
      },
      { maxRetries: 2, baseDelay: 1000 }
    );

    const icsData = await response.text();
    await debugSave('02-google-calendar.ics', icsData);

    // Parse iCal
    const now = new Date();
    const threeMonthsLater = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);

    const occurrences = await expandCalendar(icsData, now, threeMonthsLater, {
      includeAllDay: true,
    });
    const events: ScrapedEvent[] = [];
    const urls = new Set<string>();
    for (const { entry, id, startDate } of occurrences) {
      const title = entry.summary;
      if (!title || shouldExclude(title)) continue;
      const day = startDate.toISOString().slice(0, 10);
      const original = BASE_URL + '/events#' + day + '-' + startDate.getTime();
      // Preserve the existing key for single sessions. Give simultaneous listings distinct URLs.
      const url = urls.has(original) ? original + '-' + encodeURIComponent(id) : original;
      if (urls.has(url)) continue;
      urls.add(url);
      events.push({
        sourceId: 'udharma-gc-' + id,
        source: 'UDHARMA',
        title,
        description: entry.description ? stripHtml(entry.description) : undefined,
        startDate,
        timeUnknown: entry.start?.dateOnly === true,
        location: entry.location || 'Urban Dharma, 697 Haywood Rd, Asheville, NC',
        zip: '28806',
        organizer: 'Urban Dharma',
        price: 'Free',
        url,
        imageUrl: DEFAULT_IMAGE_URL,
      });
    }
    return events;
  } catch (error) {
    console.error('[UDharma] Google Calendar scrape failed:', error);
    throw error;
  }
}

export async function scrapeUDharma(): Promise<ScrapedEvent[]> {
  console.log('[UDharma] Starting scrape...');

  // Scrape both sources in parallel
  const [specialEvents, calendarEvents] = await pairedListings(
    scrapeSpecialEvents(),
    scrapeGoogleCalendarEvents()
  );

  // Combine and deduplicate
  const allEvents: ScrapedEvent[] = [...specialEvents];
  const specialTitles = new Set(
    specialEvents.map((e) => e.title.toLowerCase() + '|' + e.startDate.getTime())
  );

  // Add calendar events that don't duplicate special events
  for (const calEvent of calendarEvents) {
    if (!specialTitles.has(calEvent.title.toLowerCase() + '|' + calEvent.startDate.getTime())) {
      allEvents.push(calEvent);
    }
  }

  await debugSave('04-combined-events.json', allEvents);

  // Generate validation report
  const report = generateValidationReport(allEvents);
  await debugSave('05-validation-report.txt', report);

  console.log(
    `[UDharma] Finished. Found ${allEvents.length} total events (${specialEvents.length} special, ${calendarEvents.length} calendar)`
  );
  return allEvents;
}

function generateValidationReport(events: ScrapedEvent[]): string {
  const lines: string[] = [
    `VALIDATION REPORT - UDharma NC`,
    `Generated: ${new Date().toISOString()}`,
    `Total events: ${events.length}`,
    '',
    '=== DATE VALIDATION ===',
  ];

  const now = new Date();
  const oneYearFromNow = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);

  for (const event of events) {
    const date = event.startDate;
    const issues: string[] = [];

    if (isNaN(date.getTime())) {
      issues.push('INVALID DATE');
    } else if (date < now) {
      issues.push('IN PAST');
    } else if (date > oneYearFromNow) {
      issues.push('TOO FAR FUTURE');
    }

    const hours = date.getHours();
    const mins = date.getMinutes();
    if (hours === 0 && mins === 0) {
      issues.push('MIDNIGHT (missing time?)');
    }

    if (issues.length > 0) {
      lines.push(`  ${event.title.slice(0, 50)}`);
      lines.push(
        `    Date: ${date.toISOString()} -> ${date.toLocaleString('en-US', { timeZone: 'America/New_York' })}`
      );
      lines.push(`    Issues: ${issues.join(', ')}`);
    }
  }

  lines.push('', '=== FIELD COMPLETENESS ===');
  const withImages = events.filter((e) => e.imageUrl).length;
  const withPrices = events.filter((e) => e.price && e.price !== 'Unknown').length;
  const withDescriptions = events.filter((e) => e.description).length;

  lines.push(
    `  With images: ${withImages}/${events.length} (${events.length > 0 ? Math.round((withImages / events.length) * 100) : 0}%)`
  );
  lines.push(
    `  With prices: ${withPrices}/${events.length} (${events.length > 0 ? Math.round((withPrices / events.length) * 100) : 0}%)`
  );
  lines.push(
    `  With descriptions: ${withDescriptions}/${events.length} (${events.length > 0 ? Math.round((withDescriptions / events.length) * 100) : 0}%)`
  );

  lines.push('', '=== SAMPLE EVENTS ===');
  for (const event of events.slice(0, 10)) {
    lines.push(`  Title: ${event.title}`);
    lines.push(`  Date (UTC): ${event.startDate.toISOString()}`);
    lines.push(
      `  Date (ET): ${event.startDate.toLocaleString('en-US', { timeZone: 'America/New_York' })}`
    );
    lines.push(`  Location: ${event.location || 'N/A'}`);
    lines.push(`  Price: ${event.price || 'N/A'}`);
    lines.push(`  URL: ${event.url}`);
    lines.push(`  Source ID: ${event.sourceId}`);
    lines.push('');
  }

  return lines.join('\n');
}
