/**
 * Looks for each truck's new or changed logo and adds it for review, as the weekly
 * /api/cron/food-truck-logos does. Admins approve them at /admin/food-truck-logos.
 *
 *   npm run food-trucks:logos                    # every truck
 *   npm run food-trucks:logos -- --only <key,...>
 *   npm run food-trucks:logos -- --live          # allow a database that isn't local
 */
import { closeDb } from '../../lib/db';
import { checkLogos } from '../../lib/db/queries/foodTruckLogos';
import { FOOD_TRUCKS } from '../../lib/food-trucks/directory';
import { checkDatabase } from './database';

const args = process.argv.slice(2);
const onlyAt = args.indexOf('--only');
const only = onlyAt >= 0 ? (args[onlyAt + 1] ?? '').split(',').filter(Boolean) : null;

async function main() {
  checkDatabase(args);
  const trucks = only ? FOOD_TRUCKS.filter((truck) => only.includes(truck.key)) : FOOD_TRUCKS;
  const found = await checkLogos(trucks);
  const names = found.trucks.map((truck) => `  ${truck.name}`).join('\n');
  if (found.trucks.length === 0) console.log('No new or changed logos');
  else
    console.log(
      `${found.approved ? 'Approved, as the first run' : 'Waiting for review'}:\n${names}`
    );
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
