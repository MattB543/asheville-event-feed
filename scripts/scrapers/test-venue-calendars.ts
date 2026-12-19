/**
 * Test Script for the venue calendars (lib/scrapers/venueCalendars.ts)
 *
 * Scrape-only: reads every venue (or the ones named), prints its events and runs the shared checks
 * in civicChecks.ts. Exits 1 when a venue can't be read or a check finds a problem.
 *
 * Usage:
 *   npm run test:venues                    # all
 *   npm run test:venues -- eulogy barleys  # by key
 */

import 'dotenv/config';
import * as fs from 'fs';
import * as path from 'path';

// Set up debug directory BEFORE importing scraper
const DEBUG_DIR = path.join(process.cwd(), 'debug-scraper-venues');
if (!fs.existsSync(DEBUG_DIR)) {
  fs.mkdirSync(DEBUG_DIR, { recursive: true });
}
process.env.DEBUG_DIR = DEBUG_DIR;

import { VENUES, scrapeVenueCalendar } from '../../lib/scrapers/venueCalendars';
import { checkEvents, exitOnProblems } from './civicChecks';

function formatDate(date: Date, timeUnknown?: boolean): string {
  return date.toLocaleString('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(!timeUnknown && { hour: 'numeric', minute: '2-digit' }),
  });
}

async function main() {
  const keys = process.argv.slice(2);
  const venues = VENUES.filter((venue) => keys.length === 0 || keys.includes(venue.key));
  const results = await Promise.allSettled(venues.map(scrapeVenueCalendar));

  const failures: string[] = [];
  const events = results.flatMap((result, i) => {
    if (result.status === 'fulfilled') return result.value;
    failures.push(`${venues[i].name} failed: ${result.reason}`);
    return [];
  });

  venues.forEach((venue, i) => {
    const result = results[i];
    const list = result.status === 'fulfilled' ? result.value : [];
    console.log(`\n## ${venue.name}: ${list.length}`);
    for (const e of list) {
      console.log(
        `  ${formatDate(e.startDate, e.timeUnknown)} | ${e.title} | ${e.price} | ` +
          `${e.imageUrl ? 'image' : 'no image'} | ${e.description?.length ?? 0} chars`
      );
    }
  });
  await fs.promises.writeFile(path.join(DEBUG_DIR, 'events.json'), JSON.stringify(events, null, 1));

  console.log();
  // Many venues list only the act's name, and the 60-day horizon is the government calendars'.
  // The merge check assumes one organizer per source; deduplication.test.ts covers this source.
  const problems = checkEvents(events).filter(
    (p) => !/^(?:Missing description|Outside today\.\.horizon|Dedup would merge):/.test(p)
  );
  console.log(
    `${events.length} events from ${venues.length - failures.length}/${venues.length} venues`
  );
  exitOnProblems([...failures, ...problems]);
}

main().catch((error) => {
  console.error('TEST FAILED', error);
  process.exit(1);
});
