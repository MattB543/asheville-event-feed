/**
 * Reads the food truck schedules by hand, as /api/cron/food-trucks does.
 *
 *   npm run food-trucks:refresh -- --dry-run             # print the stops, use no database
 *   npm run food-trucks:refresh -- --only <key,...>      # just these sources
 *   npm run food-trucks:refresh -- --live                # allow a database that isn't local
 *
 * The site caches what it reads, so a run shows up there within the hour.
 */
import { closeDb } from '../../lib/db';
import { readArgs } from './args';
import { checkDatabase } from './database';
import { FOOD_TRUCK_PLACES, FOOD_TRUCKS } from '../../lib/food-trucks/directory';
import {
  dbStopStore,
  refreshFoodTrucks,
  type StopRow,
  type StopStore,
} from '../../lib/food-trucks/refresh';
import { sourcesToRead } from '../../lib/food-trucks/sources';

function printStops(source: string, rows: StopRow[]) {
  console.log(`\n${source}: ${rows.length} stops`);
  const sorted = [...rows].sort((a, b) => a.stopDate.localeCompare(b.stopDate));
  for (const row of sorted) {
    const times = `${row.startTime ?? '?'}-${row.endTime ?? '?'}`;
    const truck = row.truckKey ?? `"${row.truckName}" (no match)`;
    const place =
      row.placeKey ?? `"${row.placeName}" (no match), ${row.address ?? 'no address given'}`;
    console.log(`  ${row.stopDate}  ${times.padEnd(11)}  ${truck}  @ ${place}`);
  }
}

const dryRunStore: StopStore = {
  upcoming: () => Promise.resolve({ stops: 0, checkedAt: null }),
  replace: (source, _today, rows) => Promise.resolve(printStops(source, rows)),
};

async function main() {
  const all = sourcesToRead();
  const { dryRun, live, only } = readArgs(
    process.argv.slice(2),
    all.map((source) => source.key)
  );
  const sources = only ? all.filter((source) => only.includes(source.key)) : all;

  if (!dryRun) checkDatabase(live);

  const result = await refreshFoodTrucks({
    sources,
    trucks: FOOD_TRUCKS,
    places: FOOD_TRUCK_PLACES,
    store: dryRun ? dryRunStore : dbStopStore,
  });

  console.log('');
  for (const { key, ok, stops, ms, error } of result.sources) {
    const outcome = ok ? `${stops} stops` : `FAILED: ${error}`;
    console.log(`${key.padEnd(32)} ${`${(ms / 1000).toFixed(1)}s`.padStart(6)}  ${outcome}`);
  }
  console.log(`\nTrucks not in trucks.json (${result.unmatchedTrucks.length}):`);
  for (const name of result.unmatchedTrucks) console.log(`  ${name}`);
  console.log(`Places not in places.json (${result.unmatchedPlaces.length}):`);
  for (const name of result.unmatchedPlaces) console.log(`  ${name}`);
  if (result.sources.some((source) => !source.ok)) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(closeDb);
