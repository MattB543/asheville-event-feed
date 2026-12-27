/**
 * Reads trucks' review scores on Google and Facebook and saves them for /food-trucks. The nightly
 * local job runs it on Mondays (scripts/run-local-events.ts), and each run reads the 34 trucks that
 * have waited longest, so all of them get a turn about every three weeks.
 *
 *   npm run food-trucks:reviews -- --dry-run       # print the scores, use no database
 *   npm run food-trucks:reviews -- --only <key,...>   # these trucks, whoever's turn it is
 *   npm run food-trucks:reviews -- --facebook      # or --google: just that site
 *   npm run food-trucks:reviews -- --live          # allow a database that isn't local
 *
 * It opens the pages in the installed Chrome, in a window and signed out: Google leaves the count
 * out of what a windowless one gets, and Facebook writes the score in with a script. It makes no
 * attempt to look like anything else, and the first page that asks for a sign-in or a "not a robot"
 * check ends that site's run. Never give it an account.
 */
import { chromium, type Browser } from '@playwright/test';
import { closeDb } from '../../lib/db';
import { queryReviews, saveReviews } from '../../lib/db/queries/foodTruckReviews';
import { completeCronJob, failCronJob, startCronJob } from '../../lib/cron/jobTracker';
import { FOOD_TRUCKS } from '../../lib/food-trucks/directory';
import {
  parseFacebook,
  parseGoogle,
  reviewsUrl,
  trucksDue,
  type ReadScore,
} from '../../lib/food-trucks/reviews';
import type { FoodTruck, ReviewSite } from '../../lib/food-trucks/types';
import { readArgs } from './args';
import { checkDatabase } from './database';

/** The nightly job it runs in has an hour for everything, so each site stops starting pages here */
const SITE_MINUTES = 15;
/** A site whose pages mostly can't be read has changed or is refusing us */
const FEWEST_READ = 0.5;

const SITES: Record<
  ReviewSite,
  {
    ready: RegExp;
    refused: RegExp;
    parse: (text: string) => ReadScore | null;
    /** Pages open at once, and the wait after each */
    tabs: number;
    pauseMs: number;
  }
> = {
  google: {
    ready: /\bOverview\b/,
    refused: /\/sorry\/|consent\.google|accounts\.google/,
    parse: parseGoogle,
    // It answered 429 after about 130 pages in 4 minutes (2026-12-26)
    tabs: 1,
    pauseMs: 5_000,
  },
  facebook: {
    ready: /% recommend \(|Not yet rated|isn.t available/i,
    refused: /\/login|\/checkpoint|captcha/i,
    parse: parseFacebook,
    tabs: 3,
    pauseMs: 0,
  },
};

interface SiteResult {
  scores: { truck: FoodTruck; site: ReviewSite; read: ReadScore }[];
  /** Pages that opened, with a score or without one */
  opened: number;
  pages: number;
  /** Trucks Google says have closed for good: take them out of trucks.json */
  closed: string[];
  /** Why it stopped early */
  refused?: string;
}

async function readSite(browser: Browser, site: ReviewSite, trucks: FoodTruck[]) {
  const { ready, refused, parse, tabs, pauseMs } = SITES[site];
  const queue = trucks.flatMap((truck) => {
    const url = reviewsUrl(truck, site);
    return url ? [{ truck, url }] : [];
  });
  const result: SiteResult = { scores: [], opened: 0, pages: queue.length, closed: [] };
  const context = await browser.newContext({ locale: 'en-US' });

  const stopAt = Date.now() + SITE_MINUTES * 60_000;

  const readNext = async (): Promise<void> => {
    const next = result.refused || Date.now() > stopAt ? undefined : queue.shift();
    if (!next) return;
    const { truck, url } = next;
    const page = await context.newPage();
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      const status = response?.status() ?? 0;
      if ([403, 429].includes(status) || refused.test(page.url())) {
        result.refused = `${truck.key}: ${status} at ${new URL(page.url()).pathname}`;
        return;
      }
      await page
        .waitForFunction(
          ([source, flags]) => new RegExp(source, flags).test(document.body.innerText),
          [ready.source, ready.flags],
          { timeout: 12_000 }
        )
        .catch(() => {});
      const text = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
      if (ready.test(text)) {
        result.opened++;
        // Never from a half-loaded page: the only score on it can be another business's
        const read = parse(text);
        if (read) result.scores.push({ truck, site, read });
      }
      if (site === 'google' && /\bPermanently closed\b/.test(text)) result.closed.push(truck.name);
    } catch (error) {
      console.error(`${site} ${truck.key}: ${String(error).split('\n')[0]}`);
    } finally {
      await page.close();
    }
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
    return readNext();
  };
  await Promise.all(Array.from({ length: tabs }, readNext));
  await context.close();
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  const asked = (['google', 'facebook'] as const).filter((site) => args.includes(`--${site}`));
  const sites: readonly ReviewSite[] = asked.length > 0 ? asked : ['google', 'facebook'];
  const { dryRun, live, only } = readArgs(
    args.filter((arg) => !['--google', '--facebook'].includes(arg)),
    FOOD_TRUCKS.map((truck) => truck.key)
  );
  if (!dryRun) checkDatabase(live);
  const runId = dryRun ? null : await startCronJob('food-truck-reviews');

  try {
    const trucks = only
      ? FOOD_TRUCKS.filter((truck) => only.includes(truck.key))
      : trucksDue(FOOD_TRUCKS, dryRun ? [] : await queryReviews());
    const browser = await chromium.launch({ channel: 'chrome', headless: false });
    const problems: string[] = [];
    const summary: Record<string, unknown> = {};
    try {
      for (const site of sites) {
        const { scores, opened, pages, closed, refused } = await readSite(browser, site, trucks);
        for (const { truck, read } of scores) {
          console.log(`${site.padEnd(8)}  ${truck.name}: ${read.score} (${read.count})`);
        }
        console.log(`${site}: ${scores.length} scores, ${opened} of ${pages} pages opened`);
        if (closed.length > 0) console.log(`Closed for good: ${closed.join(', ')}`);
        if (refused) problems.push(`${site} refused us (${refused})`);
        else if (opened < pages * FEWEST_READ) {
          problems.push(`${site}: only ${opened} of ${pages} pages opened`);
        }
        summary[site] = { scores: scores.length, opened, pages, closed, refused };
        if (!dryRun) {
          await saveReviews(
            scores.map(({ truck, read }) => ({ truckKey: truck.key, site, ...read }))
          );
        }
      }
    } finally {
      await browser.close();
    }
    if (problems.length > 0) throw new Error(problems.join('; '));
    await completeCronJob(runId, summary);
  } catch (error) {
    if (runId) await failCronJob(runId, error);
    throw error;
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(closeDb);
