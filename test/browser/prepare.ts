/**
 * Fills the browser tests' database with a few sample events before the test server starts.
 * Run by playwright.config.ts with TEST_DATABASE_URL set, so the app reads this database.
 */
import { rmSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { assertTestDatabase, TEST_DATABASE_URL, TEST_OUTBOX_DIR } from '../database';
import setup from '../dbGlobalSetup';
import { db, closeDb } from '../../lib/db';
import { events, groups } from '../../lib/db/schema';
import { getWeekendDays } from '../../lib/utils/dateFilters';
import { parseAsEastern } from '../../lib/utils/timezone';

// Evenings in the coming days: 23:00 UTC is 7 PM Eastern for most of the year
const daysFromNow = (days: number) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  date.setUTCHours(23, 0, 0, 0);
  return date;
};

const SAMPLE_EVENTS = [
  {
    title: 'Sample Bluegrass Jam',
    location: 'Jack of the Wood, 95 Patton Ave, Asheville, NC',
    price: '$10',
    tags: ['Live Music'],
    days: 1,
  },
  {
    title: 'Sample Pottery Class',
    location: 'Odyssey ClayWorks, 236 Clingman Ave, Asheville, NC',
    price: '$45',
    tags: ['Classes'],
    days: 2,
  },
  {
    title: 'Sample Yoga in the Park',
    location: 'Pack Square Park, 80 Court Plaza, Asheville, NC',
    price: 'Free',
    tags: ['Fitness'],
    days: 3,
    // Fixed ids, so the tests can open these pages by URL (a URL ends in the id's first 6 characters)
    id: 'b0b0b0b0-0000-4000-8000-000000000001',
  },
  {
    title: 'Sample Hidden Event',
    location: 'Grey Eagle, 185 Clingman Ave, Asheville, NC',
    price: '$20',
    tags: ['Live Music'],
    days: 2,
    id: 'a0a0a0a0-0000-4000-8000-000000000001',
    hidden: true,
  },
  {
    title: 'Sample Past Concert',
    location: 'Grey Eagle, 185 Clingman Ave, Asheville, NC',
    price: '$20',
    tags: ['Live Music'],
    days: -10,
    id: 'c0c0c0c0-0000-4000-8000-000000000001',
  },
  {
    title: 'Sample Sunday Supper',
    location: 'The Odd, 1045 Haywood Rd, Asheville, NC',
    price: '$15',
    tags: ['Dining'],
    // Always in "this weekend", whatever day the tests run
    startDate: parseAsEastern(getWeekendDays()[2], '19:00:00'),
    score: 17,
  },
];

// The bluegrass group owns two of the events above; the others have none, like most of the directory
const SAMPLE_GROUPS = [
  {
    slug: 'sample-bluegrass-pickers',
    name: 'Sample Bluegrass Pickers',
    description: 'A weekly bluegrass jam for fiddle and banjo players.',
    category: 'music_dance',
    homeBase: 'Jack of the Wood, Asheville',
    website: 'https://example.com/pickers',
    matchKeys: ['series:sample bluegrass jam|avl go tests', 'series:sample past concert|avl go tests'],
  },
  {
    slug: 'sample-fiddle-circle',
    name: 'Sample Fiddle Circle',
    description: 'Old-time fiddle and banjo players trading tunes.',
    category: 'music_dance',
    homeBase: 'Black Mountain',
    matchKeys: [],
  },
  {
    slug: 'sample-chess-club',
    name: 'Sample Chess Club',
    description: 'Casual chess games.',
    category: 'games_hobbies',
    homeBase: 'Asheville',
    matchKeys: [],
  },
];

async function prepare() {
  // Run by hand without TEST_DATABASE_URL, `db` would otherwise use .env's database and empty it
  assertTestDatabase(TEST_DATABASE_URL);
  process.env.DATABASE_URL = TEST_DATABASE_URL;

  // The last run's cached feed would outlive the reseed (its ids no longer exist)
  rmSync('.next/cache/fetch-cache', { recursive: true, force: true });
  rmSync(TEST_OUTBOX_DIR, { recursive: true, force: true });
  await setup();
  await db.execute(sql`TRUNCATE events, groups, email_subscribers, email_signups CASCADE`);
  await db.insert(events).values(
    SAMPLE_EVENTS.map((event, i) => ({
      id: event.id,
      hidden: event.hidden,
      sourceId: `sample-${i}`,
      source: 'AVL_TODAY',
      title: event.title,
      description: `${event.title}: a sample event for the browser tests.`,
      startDate: event.startDate ?? daysFromNow(event.days),
      location: event.location,
      organizer: 'AVL GO tests',
      price: event.price,
      tags: event.tags,
      // The feed shows only top-rated events until a day is expanded
      score: event.score ?? 18,
      url: `https://example.com/sample-${i}`,
      lastSeenAt: new Date(),
    }))
  );
  await db
    .insert(groups)
    .values(SAMPLE_GROUPS.map((group) => ({ ...group, directoryKey: `c:${group.slug}` })));
  await closeDb();
}

prepare().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
