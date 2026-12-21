/**
 * Reads the venues' food truck schedules live and prints what each one lists. Writes nothing.
 *
 *   npx tsx scripts/food-trucks/test-venues.ts                     # all
 *   npx tsx scripts/food-trucks/test-venues.ts dry-falls turgua    # by key
 *   npx tsx scripts/food-trucks/test-venues.ts --stops [key...]    # every stop, not just the names
 */

import { VENUE_SOURCES } from '../../lib/food-trucks/sources/venues';
import { addDays } from '../../lib/food-trucks/sources/venueText';
import { getTodayStringEastern } from '../../lib/utils/timezone';

async function main() {
  const args = process.argv.slice(2);
  const showStops = args.includes('--stops');
  const keys = args.filter((arg) => !arg.startsWith('--'));
  const sources = VENUE_SOURCES.filter(({ key }) => keys.length === 0 || keys.includes(key));

  const today = getTodayStringEastern();
  const range = { today, until: addDays(today, 60), signal: AbortSignal.timeout(90000) };
  const results = await Promise.allSettled(sources.map((source) => source.read(range)));

  let total = 0;
  results.forEach((result, i) => {
    const { name, key, trusted } = sources[i];
    const heading = `\n${name} (${key}${trusted ? '' : ', not trusted'})`;
    if (result.status === 'rejected') {
      console.log(`${heading}: FAILED, ${result.reason}`);
      process.exitCode = 1;
      return;
    }
    const stops = result.value;
    total += stops.length;
    const dates = stops.length > 0 ? `, ${stops[0].date} to ${stops.at(-1)!.date}` : '';
    console.log(`${heading}: ${stops.length} stops${dates}`);
    if (showStops) {
      for (const { date, start, end, truckName } of stops) {
        const day = new Date(date).toLocaleDateString('en-US', {
          weekday: 'short',
          timeZone: 'UTC',
        });
        console.log(`  ${day} ${date}  ${start ?? '  ?  '}-${end ?? '  ?  '}  ${truckName}`);
      }
    } else {
      console.log(`  ${[...new Set(stops.map((stop) => stop.truckName))].sort().join(', ')}`);
    }
  });
  console.log(`\n${total} stops from ${sources.length} venues`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
