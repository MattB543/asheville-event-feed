/**
 * Looks for each truck's new or changed logo and adds it for review, as the weekly
 * /api/cron/food-truck-logos does. Admins approve them at /admin/food-truck-logos.
 *
 *   npm run food-trucks:logos -- --dry-run       # print the pictures it finds, use no database
 *   npm run food-trucks:logos -- --only <key,...>
 *   npm run food-trucks:logos -- --live          # allow a database that isn't local
 */
import { closeDb } from '../../lib/db';
import { checkLogos } from '../../lib/db/queries/foodTruckLogos';
import { FOOD_TRUCKS } from '../../lib/food-trucks/directory';
import { findLogos } from '../../lib/food-trucks/logos';
import { readArgs } from './args';
import { checkDatabase } from './database';

async function main() {
  const { dryRun, live, only } = readArgs(
    process.argv.slice(2),
    FOOD_TRUCKS.map((truck) => truck.key)
  );
  const trucks = only ? FOOD_TRUCKS.filter((truck) => only.includes(truck.key)) : FOOD_TRUCKS;

  if (dryRun) {
    const { logos, read } = await findLogos(trucks, new Map());
    for (const { truck, from } of logos) console.log(`${truck.name}: ${from}`);
    console.log(`\n${logos.length} logos; ${read} of ${trucks.length} trucks had a picture`);
    return;
  }

  checkDatabase(live);
  const { added, failed, read } = await checkLogos(trucks);
  for (const truck of added) console.log(`Waiting for review: ${truck.name}`);
  for (const truck of failed) console.log(`Couldn't add: ${truck.name}`);
  console.log(`${added.length} new or changed; ${read} of ${trucks.length} trucks had a picture`);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(closeDb);
