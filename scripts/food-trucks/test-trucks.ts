/**
 * Reads every truck's own schedule live and prints the stops. Writes nothing.
 *
 *   npx tsx scripts/food-trucks/test-trucks.ts [part of a source key]
 */

import '../../lib/config/env';
import { TRUCK_SOURCES } from '../../lib/food-trucks/sources/trucks';
import { getTodayStringEastern } from '../../lib/utils/timezone';

async function main() {
  const today = getTodayStringEastern();
  const until = new Date(Date.parse(today) + 60 * 86_400_000).toISOString().slice(0, 10);
  const only = process.argv[2] ?? '';
  const sources = TRUCK_SOURCES.filter((source) => source.key.includes(only));
  const results = await Promise.allSettled(
    sources.map((source) => source.read({ today, until, signal: AbortSignal.timeout(150_000) }))
  );

  let total = 0;
  let failed = 0;
  results.forEach((result, index) => {
    const { key, pageUrl } = sources[index];
    if (result.status === 'rejected') {
      failed++;
      console.log(`\nFAILED ${key} ${pageUrl}\n  ${String(result.reason)}`);
      return;
    }
    const stops = result.value.sort((a, b) => a.date.localeCompare(b.date));
    total += stops.length;
    const span = stops.length ? `, ${stops[0].date} to ${stops.at(-1)!.date}` : '';
    console.log(`\n${key}: ${stops.length}${span}  ${pageUrl}`);
    for (const stop of stops) {
      const where = [stop.placeName, stop.address, stop.lat && `${stop.lat},${stop.lng}`];
      console.log(
        `  ${stop.date} ${stop.start ?? '--:--'}-${stop.end ?? '--:--'}  ${where.filter(Boolean).join(' | ')}`
      );
    }
  });
  console.log(
    `\n${total} stops from ${sources.length} sources, ${failed} failed (${today} to ${until})`
  );
}

void main();
