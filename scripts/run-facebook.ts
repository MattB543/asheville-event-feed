/** Run just Facebook through the tracked scrape, upsert, photo and dedup pipeline. */
import { env, FB_CONFIG, isLocalScrapeRuntime } from '../lib/config/env';
import { GET as scrape } from '../app/api/cron/scrape/route';

async function main() {
  if (!env.CRON_SECRET || !FB_CONFIG.enabled || !isLocalScrapeRuntime()) {
    throw new Error('Facebook requires a local run with FB_ENABLED=true and CRON_SECRET set.');
  }
  const response = await scrape(
    new Request('http://localhost/api/cron/scrape?source=Facebook', {
      headers: { authorization: `Bearer ${env.CRON_SECRET}` },
    })
  );
  const { success, stats, error } = await response.json();
  if (!response.ok || !success || !stats?.scrapers?.[0]?.ok) {
    throw new Error(error ?? stats?.scrapers?.[0]?.error ?? 'Facebook scrape failed');
  }
  console.log(
    `[Facebook] Kept ${stats.scraped} events, ${stats.inserted} new, ${stats.updated} updated, ` +
      `${stats.duplicatesRemoved} duplicates removed, ${stats.failures.upsert} failed writes`
  );
  if (stats.failures.upsert) throw new Error('Some Facebook events could not be saved.');
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('[Facebook]', error instanceof Error ? error.message : error);
    process.exit(1);
  });
