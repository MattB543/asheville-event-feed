/**
 * Cron health digest — the "is everything still running clean?" check.
 *
 * Reads cron_job_runs (the durable record) rather than Vercel runtime logs, which
 * only survive ~1h. Run it every few days:
 *
 *   npm run cron:health          # last 3 days
 *   npm run cron:health -- 7     # last 7 days
 *
 * Exits 1 if anything looks wrong, so it can be wired into a check later.
 */
import '../lib/config/env';
import { missedSchedules } from '../lib/cron/schedules';
import postgres from 'postgres';
import { extractionOutage, type RefreshOutcome } from '../lib/camps/refresh';
import { NEWS_SOURCES } from '../lib/news/registry';

const DAYS = Number(process.argv[2]) || 3;
const sql = postgres(process.env.DATABASE_URL!, { ssl: 'require', max: 1, prepare: false });

type ScraperStat = { name: string; ok: boolean; events: number; ms: number; error?: string };

const problems: string[] = [];
const hr = (c = '-') => console.log(c.repeat(74));
const fmtAge = (h: number) => (h < 48 ? `${h.toFixed(1)}h` : `${(h / 24).toFixed(1)}d`);

async function jobSummary() {
  console.log(`\nJOB RUNS — last ${DAYS} days`);
  hr();
  console.log(
    'job'.padEnd(15) +
      'runs'.padEnd(7) +
      'failed'.padEnd(8) +
      'last run (UTC)'.padEnd(22) +
      'cadence'
  );
  hr();

  const rows = await sql<
    {
      job_name: string;
      runs: number;
      failed: number;
      last_run: string;
      age_hours: number;
      median_gap: number | null;
      max_gap: number | null;
    }[]
  >`
    with gaps as (
      select job_name, started_at,
             (extract(epoch from (started_at - lag(started_at)
               over (partition by job_name order by started_at))) / 3600)::float8 as gap_hours,
             status
      from cron_job_runs
      where started_at > now() - make_interval(days => ${DAYS})
    )
    select job_name,
           count(*)::int as runs,
           count(*) filter (where status = 'failed' or (status='running' and started_at < now() - interval '30 minutes'))::int as failed,
           to_char(max(started_at) at time zone 'UTC', 'MM-DD HH24:MI') as last_run,
           (extract(epoch from (now() - max(started_at))) / 3600)::float8 as age_hours,
           (percentile_cont(0.5) within group (order by gap_hours))::float8 as median_gap,
           max(gap_hours)::float8 as max_gap
    from gaps group by job_name order by job_name`;

  const successes = await sql<{ job_name: string; started_at: Date }[]>`
    select job_name, started_at from cron_job_runs
    where status='success' and started_at >= now() - make_interval(days => ${Math.max(DAYS, 8) + 1})
      and coalesce(result->>'onlyLocal','false') <> 'true' and result->>'onlySource' is null`;
  problems.push(...missedSchedules(successes, new Date(), DAYS));
  if (rows.length === 0) {
    problems.push(`No cron runs recorded at all in the last ${DAYS} days.`);
    console.log('(no runs recorded)');
    return;
  }

  for (const r of rows) {
    const median = r.median_gap ?? 0;

    const gapNote = median > 0 ? `${median.toFixed(1)}h typical` : 'n/a';
    console.log(
      r.job_name.padEnd(15) +
        String(r.runs).padEnd(7) +
        String(r.failed).padEnd(8) +
        `${r.last_run} (${fmtAge(r.age_hours)})`.padEnd(22) +
        gapNote
    );
    if (r.failed > 0) problems.push(`${r.job_name}: ${r.failed} failed run(s).`);
  }
}

async function scrapeDetail() {
  console.log(`\nSCRAPE RUNS — newest first`);
  hr();
  console.log(
    'when (UTC)'.padEnd(14) +
      'scrapers'.padEnd(18) +
      'new'.padEnd(7) +
      'updated'.padEnd(9) +
      'dupes'.padEnd(7) +
      'photos'.padEnd(9) +
      'dur'
  );
  hr();

  const runs = await sql<{ t: string; result: Record<string, unknown>; secs: number | null }[]>`
    select to_char(started_at at time zone 'UTC','MM-DD HH24:MI') as t,
           result, (duration_ms / 1000.0)::float8 as secs
    from cron_job_runs
    where job_name = 'scrape' and started_at > now() - make_interval(days => ${DAYS})
    order by started_at desc`;

  const failureTally = new Map<string, { n: number; error: string }>();
  const zeroEvent = new Map<string, number>();
  // Runs each scraper took part in: the nightly ?only=local run has just the local-only ones.
  const appearances = new Map<string, number>();
  let latestFacebook: ScraperStat | undefined;
  let sawNewFields = false;
  // Facebook photo copies (result.facebookImages): a failed copy never fails the scrape
  const photos = { runs: 0, copied: 0, failed: 0, threw: 0, error: '' };

  for (const run of runs) {
    const r = run.result ?? {};
    const scrapers = (r.scrapers as ScraperStat[] | undefined) ?? [];
    const inserted = r.inserted as number | undefined;
    const updated = r.updated as number | undefined;
    if (inserted !== undefined) sawNewFields = true;

    const okCount = scrapers.filter((s) => s.ok).length;
    const scraperCell = scrapers.length
      ? `${okCount}/${scrapers.length} ok${r.onlyLocal ? ' (local)' : r.onlySource ? ' (one)' : ''}`
      : '(not recorded)';

    // Runs from before the photo copying shipped have no facebookImages
    const fb = r.facebookImages as
      | { copied?: number; failed?: number; candidates?: number; error?: string }
      | undefined;
    let photoCell = '-';
    if (fb?.error) {
      photos.threw++;
      photos.error = fb.error;
      photoCell = 'error';
    } else if (fb) {
      photos.runs++;
      photos.copied += fb.copied ?? 0;
      photos.failed += fb.failed ?? 0;
      photoCell = `${fb.copied ?? 0}/${fb.candidates ?? 0}`;
    }

    console.log(
      run.t.padEnd(14) +
        scraperCell.padEnd(18) +
        String(inserted ?? '?').padEnd(7) +
        String(updated ?? '?').padEnd(9) +
        String((r.duplicatesRemoved as number) ?? '?').padEnd(7) +
        photoCell.padEnd(9) +
        // A run whose process died never records a duration.
        (run.secs == null ? '?' : `${run.secs.toFixed(0)}s`)
    );

    for (const s of scrapers) {
      if (s.name === 'Facebook') latestFacebook ??= s;
      appearances.set(s.name, (appearances.get(s.name) ?? 0) + 1);
      if (!s.ok) {
        const prev = failureTally.get(s.name);
        failureTally.set(s.name, {
          n: (prev?.n ?? 0) + 1,
          error: prev?.error ?? s.error ?? 'unknown',
        });
      } else if (s.events === 0) {
        zeroEvent.set(s.name, (zeroEvent.get(s.name) ?? 0) + 1);
      }
    }
  }

  if (runs.length && !sawNewFields) {
    console.log('\n  Note: these runs predate per-scraper tracking. Deploy and wait one run.');
  }

  // Older single-source retries predate the onlySource field.
  const latest = runs.find(
    ({ result }) =>
      !result?.onlyLocal &&
      !result?.onlySource &&
      Array.isArray(result?.scrapers) &&
      result.scrapers.length > 1
  )?.result;
  const skipped = (latest?.skippedSources as string[] | undefined) ?? [];
  if (skipped.length) {
    console.log(`\n  Skipped by design (local-only): ${skipped.join(', ')}`);
  }

  const insertedBySource = (latest?.insertedBySource as Record<string, number> | undefined) ?? {};
  const topSources = Object.entries(insertedBySource).sort((a, b) => b[1] - a[1]);
  if (topSources.length) {
    console.log(
      `  New events on last full run by source: ${topSources.map(([s, n]) => `${s}=${n}`).join(', ')}`
    );
  }

  // Once a night: even a one-day check needs to flag an empty discovery.
  // A later successful standalone retry supersedes a low-yield first pass.
  if (latestFacebook) {
    const status = latestFacebook.ok
      ? `${latestFacebook.events} events`
      : `FAILED: ${latestFacebook.error ?? 'unknown error'}`;
    console.log(`  Latest Facebook scrape: ${status}`);
    if (latestFacebook.ok && latestFacebook.events === 0) {
      problems.push('Latest Facebook scrape kept 0 events. Check login and event discovery.');
    }
  }

  // Facebook's photo links die about 4 days after they're scraped, so copies that keep
  // failing lose photos for good. A few failures are normal (formats we don't accept).
  if (photos.runs || photos.threw) {
    console.log(
      `  Facebook photos (copied/candidates above): ${photos.copied} copied, ${photos.failed} failed on ${photos.runs} run(s)`
    );
  }
  if (photos.threw) {
    problems.push(
      `Facebook photo copying errored on ${photos.threw} run(s): ${photos.error.slice(0, 60)}`
    );
  }
  if (photos.failed >= 10 && photos.failed > photos.copied) {
    problems.push(`Facebook photos: ${photos.failed} copies failed vs ${photos.copied} copied.`);
  }

  if (failureTally.size) {
    console.log(`\nSCRAPER FAILURES — last ${DAYS} days`);
    hr();
    for (const [name, { n, error }] of [...failureTally].sort((a, b) => b[1].n - a[1].n)) {
      console.log(`${name.padEnd(24)} x${String(n).padEnd(4)} ${error.slice(0, 44)}`);
      problems.push(
        `Scraper "${name}" failed ${n}x: ${error.slice(0, name === 'Facebook' ? 200 : 60)}`
      );
    }
  }

  // A scraper that never throws but always returns nothing is the quiet failure mode.
  const alwaysEmpty = [...zeroEvent].filter(
    ([name, n]) => name !== 'Facebook' && n === appearances.get(name) && n > 1
  );
  if (alwaysEmpty.length) {
    console.log(`\nSILENT SCRAPERS — returned 0 events on every run they were in`);
    hr();
    for (const [name, n] of alwaysEmpty) {
      console.log(`${name.padEnd(24)} 0 events on all ${n} runs (no error raised)`);
      problems.push(`Scraper "${name}" returned 0 events on every run.`);
    }
  }
}

// Sources with no scraper behind them: they only change when a human submits an
// event or uploads a poster, so "stale" is normal here and not a problem. CAMPS
// events come from the camps directory (syncCampEvents in the daily camps-refresh
// job), which the CAMPS REFRESH section checks instead.
const UNSCRAPED_SOURCES = ['MANUAL', 'POSTER', 'CAMPS'];

async function staleSources() {
  console.log('\nSTALE SOURCES — no event refreshed in over 24h');
  hr();
  // last_seen_at is `timestamp without time zone` holding UTC, so compare against
  // UTC-naive now() rather than letting the client reinterpret it as local time.
  const rows = await sql<{ source: string; total: number; age_hours: number }[]>`
    select source, count(*)::int as total,
           (extract(epoch from ((now() at time zone 'UTC') - max(last_seen_at))) / 3600)::float8 as age_hours
    from events
    where source <> all(${UNSCRAPED_SOURCES})
    group by source
    having extract(epoch from ((now() at time zone 'UTC') - max(last_seen_at))) / 3600 > 24
    order by 3 desc`;

  if (rows.length === 0) {
    console.log('(none — every source refreshed within 24h)');
    return;
  }
  for (const r of rows) {
    console.log(`${r.source.padEnd(24)} ${fmtAge(r.age_hours).padEnd(8)} ${r.total} events`);
    problems.push(
      `Source ${r.source} has not refreshed in ${fmtAge(r.age_hours)}.` +
        (r.source === 'MOUNTAIN_X' ? ' It only runs by hand: npm run scrape:mountainx.' : '')
    );
  }
}

// A verify run can "succeed" while checking nothing: from 2026-01-10 every Jina
// fetch returned 402 and 2,000+ runs reported success. So judge it by the work done.
const VERIFY_IDLE_RUNS = 4;
// About a third of picks failing to fetch was normal in Oct 2026
const VERIFY_SKIP_MAX_RATE = 0.5;
const VERIFY_SKIP_MIN_ATTEMPTED = 50;

async function verifyWork() {
  console.log(`\nVERIFY — events actually checked, last ${DAYS} days`);
  hr();
  const runs = await sql<{ status: string; result: Record<string, unknown> | null }[]>`
    select status, result from cron_job_runs
    where job_name = 'verify' and started_at > now() - make_interval(days => ${DAYS})
    order by started_at desc`;

  if (runs.length === 0) {
    console.log('(no verify runs recorded)');
    return;
  }

  const checked = runs.reduce((n, run) => n + Number(run.result?.eventsChecked ?? 0), 0);
  // Pages that couldn't be fetched (bot challenges, blocks, timeouts). Work
  // still happens at a high rate, so the idle check misses it.
  // Out of events attempted: an early stop leaves picked events unattempted
  const skipped = runs.reduce((n, run) => n + Number(run.result?.eventsSkipped ?? 0), 0);
  const attempted = checked + skipped;
  const skipRate = attempted > 0 ? skipped / attempted : 0;

  // Newest-first streak of runs that had events waiting but checked none. Failed
  // and skipped (not configured) runs count too; an empty queue ends the streak.
  let idle = 0;
  for (const run of runs) {
    if (run.status === 'running') continue;
    const r = run.result ?? {};
    const nothingToDo = run.status === 'success' && !r.skipped && Number(r.eventsFiltered) === 0;
    if (Number(r.eventsChecked ?? 0) > 0 || nothingToDo) break;
    idle++;
  }

  console.log(`Runs:           ${runs.length}`);
  console.log(`Events checked: ${checked}`);
  console.log(`Fetch failures: ${skipped}/${attempted} attempted (${Math.round(skipRate * 100)}%)`);
  console.log(`Idle streak:    ${idle} run(s) in a row with events waiting and none checked`);
  if (attempted >= VERIFY_SKIP_MIN_ATTEMPTED && skipRate > VERIFY_SKIP_MAX_RATE) {
    problems.push(
      `verify: ${Math.round(skipRate * 100)}% of attempted events couldn't be fetched (bot challenges or blocks?); see eventsSkipped and the outcomes' reasons in cron_job_runs.`
    );
  }
  if (idle >= VERIFY_IDLE_RUNS) {
    problems.push(
      `verify: checked 0 events on the last ${idle} runs despite a non-empty queue (Jina key/balance? every fetch failing?).`
    );
  }
}

async function enrichment() {
  console.log('\nAI ENRICHMENT — live events inside the 3-month enrichment window');
  hr();
  // Live rows only: the AI cron skips hidden, deduped and dead rows, so counting
  // them would report a backlog that never drains.
  const [row] = await sql<{ total: number; missing: number; repeated_failures: number }[]>`
    select count(*)::int as total,
           count(*) filter (where score is null or embedding is null or ai_summary is null)::int as missing,
           count(*) filter (where (score is null or embedding is null or ai_summary is null)
                              and ai_attempts >= 3)::int as repeated_failures
    from events
    where start_date >= now() and start_date <= now() + interval '3 months'
      and hidden is not true and deduped_at is null and dead_at is null`;

  const pct = row.total ? ((1 - row.missing / row.total) * 100).toFixed(1) : '100.0';
  console.log(`In window:      ${row.total}`);
  console.log(`Enriched:       ${pct}%`);
  console.log(
    `Missing:        ${row.missing}  (of which ${row.repeated_failures} have failed at least three times)`
  );
  if (row.repeated_failures > 10) {
    problems.push(`${row.repeated_failures} events have failed enrichment at least three times.`);
  }
  if (row.missing > 200) {
    problems.push(`${row.missing} events awaiting enrichment — AI cron may be behind.`);
  }
}

// Local news (lib/news). Mountain Xpress only runs
// from `npm run news:local`, so a stale source here usually means nobody has
// run it lately, not that the scraper broke.
const NEWS_JOBS = ['news-scrape', 'news-ai'];

async function news() {
  console.log(`
NEWS — last ${DAYS} days`);
  hr();

  const lastRuns = await sql<{ job_name: string; age_hours: number }[]>`
    select job_name, (extract(epoch from (now() - max(started_at))) / 3600)::float8 as age_hours
    from cron_job_runs
    where job_name = any(${NEWS_JOBS}) and started_at > now() - make_interval(days => ${DAYS})
    group by job_name`;
  for (const job of NEWS_JOBS) {
    const run = lastRuns.find((r) => r.job_name === job);
    if (!run) problems.push(`${job}: no runs in the last ${DAYS} days.`);
    else if (run.age_hours > 7)
      problems.push(`${job}: last run ${fmtAge(run.age_hours)} ago (runs every 3h).`);
  }

  const runs = await sql<{ result: Record<string, unknown> }[]>`
    select result from cron_job_runs
    where job_name = 'news-scrape' and started_at > now() - make_interval(days => ${DAYS})
    order by started_at desc`;
  const failures = new Map<string, { n: number; error: string }>();
  for (const run of runs) {
    for (const s of (run.result?.scrapers as ScraperStat[] | undefined) ?? []) {
      if (s.ok) continue;
      const prev = failures.get(s.name);
      failures.set(s.name, { n: (prev?.n ?? 0) + 1, error: s.error ?? 'unknown' });
    }
  }
  console.log(`news-scrape runs: ${runs.length}`);
  for (const [name, { n, error }] of failures) {
    console.log(`  ${name.padEnd(28)} failed x${n}: ${error.slice(0, 40)}`);
    problems.push(`News source "${name}" failed ${n}x: ${error.slice(0, 60)}`);
  }

  // Only modules still in the registry and not paused, and only outlets not taken down.
  // Local-only sources go stale whenever nobody runs news:local, which is an
  // errand rather than a broken scraper, so they're reported apart.
  const registered = NEWS_SOURCES.filter((m) => !m.paused).map((m) => m.key);
  const localOnly = new Set(NEWS_SOURCES.filter((m) => m.localOnly).map((m) => m.key));
  const stale = await sql<{ source: string; age_hours: number }[]>`
    select a.source, (extract(epoch from (now() - max(a.last_seen_at))) / 3600)::float8 as age_hours
    from news_articles a join news_sources s on s.domain = a.outlet_domain
    where s.enabled and a.source = any(${registered}) and a.source <> 'GOOGLE_NEWS'
    group by a.source
    having extract(epoch from (now() - max(a.last_seen_at))) / 3600 > 24
    order by 2 desc`;
  const staleLocal = stale.filter((r) => localOnly.has(r.source));
  for (const r of stale.filter((r) => !localOnly.has(r.source))) {
    console.log(`  ${r.source.padEnd(28)} not seen in ${fmtAge(r.age_hours)}`);
    problems.push(`News source ${r.source} not seen in ${fmtAge(r.age_hours)}.`);
  }
  if (staleLocal.length) {
    const list = staleLocal.map((r) => `${r.source} (${fmtAge(r.age_hours)})`).join(', ');
    console.log(`  Local-only, not run lately: ${list}`);
    problems.push(`Local-only news sources are stale (${list}): run npm run news:local.`);
  }

  // Each stage's oldest waiting item: a stage that stops moving shows up here
  // even while the stages before it look fine.
  const [backlog] = await sql<
    {
      enrich: number;
      enrich_hours: number | null;
      unclustered_hours: number | null;
      dirty: number;
      dirty_hours: number | null;
      days_missing_summary: number;
    }[]
  >`
    select
      (select count(*)::int from news_articles
        where state <> 'hidden' and enriched_hash is distinct from input_hash
          and published_at > now() - interval '14 days') as enrich,
      (select (extract(epoch from (now() - min(created_at))) / 3600)::float8 from news_articles
        where state <> 'hidden' and enriched_hash is distinct from input_hash
          and published_at > now() - interval '14 days') as enrich_hours,
      (select (extract(epoch from (now() - min(enriched_at))) / 3600)::float8 from news_articles
        where state = 'live' and story_id is null) as unclustered_hours,
      (select count(*)::int from news_stories where dirty) as dirty,
      (select (extract(epoch from (now() - min(updated_at))) / 3600)::float8 from news_stories
        where dirty) as dirty_hours,
      (select count(distinct filing_day)::int from news_stories st
        where st.state = 'live' and st.top_rank is not null
          and not exists (select 1 from news_days d
                          where d.day = st.filing_day and d.input_hash not like 'stale:%')) as days_missing_summary`;
  console.log(
    `AI backlog: ${backlog.enrich} articles to enrich, ${backlog.dirty} stories to recompute, ` +
      `${backlog.days_missing_summary} days missing a summary`
  );
  const stuck: [string, number | null][] = [
    ['oldest unenriched article', backlog.enrich_hours],
    ['oldest live article without a story', backlog.unclustered_hours],
    ['oldest story waiting for recompute', backlog.dirty_hours],
  ];
  for (const [what, hours] of stuck) {
    if ((hours ?? 0) > 6) problems.push(`News AI: ${what} is ${fmtAge(hours!)} old.`);
  }
  if (backlog.days_missing_summary > 0) {
    problems.push(
      `News AI: ${backlog.days_missing_summary} day(s) with Top stories have no current summary.`
    );
  }
}

// Summer camps refresh (lib/camps/refresh.ts), daily. Like verify it can "succeed"
// while doing nothing useful (every page unreadable, Sol down), so judge it by the
// providers it actually checked and by how many have gone two weeks unchecked.
const CAMPS_RUN_MAX_AGE_HOURS = 30;
const CAMPS_IDLE_RUNS = 3;
const CAMPS_FAIL_MAX_RATE = 0.5;
const CAMPS_FAIL_MIN_CHECKED = 20;
const CAMPS_STALE_DAYS = 14;
const CAMPS_STALE_MAX_SHARE = 0.2;
// The local run is nightly, and skips the camps when its hour is nearly up
const CAMPS_LOCAL_MAX_AGE_HOURS = 54;
const CAMPS_STUCK_DAYS = 14;

async function campsRefresh() {
  console.log(`\nCAMPS REFRESH — last ${DAYS} days`);
  hr();
  const [ever] = await sql<{ n: number }[]>`
    select count(*)::int as n from cron_job_runs where job_name = 'camps-refresh'`;
  if (ever.n === 0) {
    console.log('(no camps-refresh runs yet: not deployed?)');
    return;
  }

  const runs = await sql<
    { status: string; age_hours: number; result: Record<string, unknown> | null }[]
  >`
    select status, (extract(epoch from (now() - started_at)) / 3600)::float8 as age_hours, result
    from cron_job_runs
    where job_name = 'camps-refresh' and started_at > now() - make_interval(days => ${DAYS})
    order by started_at desc`;
  // The nightly local run (result.local) must not hide a Vercel cron that stopped running
  const lastVercel = runs.find((run) => !run.result?.local);
  if (!lastVercel || lastVercel.age_hours > CAMPS_RUN_MAX_AGE_HOURS) {
    const last = lastVercel ? `${fmtAge(lastVercel.age_hours)} ago` : `not in ${DAYS} days`;
    problems.push(`camps-refresh: last Vercel run ${last} (runs daily).`);
  }

  const total = (field: string) => runs.reduce((n, run) => n + Number(run.result?.[field] ?? 0), 0);
  const checked = total('checked');
  const failed = total('failed');
  console.log(`Runs:           ${runs.length}`);
  console.log(
    `Providers:      ${checked} checked, ${total('unchanged')} unchanged, ${total('reExtracted')} re-extracted, ${total('deferred')} deferred, ${failed} failed`
  );
  const outcomes = runs.flatMap(
    (run) => (run.result?.outcomes as RefreshOutcome[] | undefined) ?? []
  );
  const replies = outcomes.flatMap((o) => o.ai ?? []);
  const unmetered = outcomes.filter(
    (o) => o.outcome === 're-extracted' && o.pages > 0 && !o.ai?.length
  );
  if (unmetered.length)
    console.log(`Camp AI:        ${unmetered.length} extractions without usage data`);
  for (const model of new Set(replies.map((reply) => reply.model))) {
    const group = replies.filter((reply) => reply.model === model);
    const priced = group.filter((reply) => reply.cost !== undefined);
    const cost = priced.reduce((sum, reply) => sum + (reply.cost ?? 0), 0);
    console.log(
      `Camp AI:        ${model}, ${group.length} replies (${group.filter((r) => r.scope === 'missing').length} about missing programs), ` +
        `${group.reduce((n, r) => n + r.searches, 0)} searches, ${group.reduce((n, r) => n + r.fetches, 0)} fetches`
    );
    console.log(
      `                ${group.reduce((n, r) => n + r.usage.inputTokens, 0)} input tokens (${group.reduce((n, r) => n + r.usage.cachedInputTokens, 0)} cached), ` +
        `${group.reduce((n, r) => n + r.usage.outputTokens, 0)} output tokens, ` +
        (priced.length
          ? `$${cost.toFixed(4)} reported for ${priced.length}/${group.length} replies`
          : 'cost unavailable')
    );
  }
  // Only the local run re-extracts (Vercel has no model key and defers what changed)
  const lastLocal = runs.find((run) => run.result?.local && run.status === 'success');
  if (!lastLocal || lastLocal.age_hours > CAMPS_LOCAL_MAX_AGE_HOURS) {
    const last = lastLocal ? `${fmtAge(lastLocal.age_hours)} ago` : `not in ${DAYS} days`;
    problems.push(
      `camps-refresh: last successful local run ${last}; changed camp pages are only re-read by it (the nightly task on Matt's PC).`
    );
  }

  // It ends as a success when the model answers nobody, or stops halfway
  const outage = extractionOutage(
    (lastLocal?.result?.outcomes as RefreshOutcome[] | undefined) ?? []
  );
  if (outage) {
    problems.push(
      `camps-refresh: ${outage.failed} providers failed in the last local run, most often with "${outage.reason.slice(0, 120)}".`
    );
  }

  // Newest-first streak of runs that had providers due but checked none. A run
  // with nothing due ends the streak.
  let idle = 0;
  for (const run of runs) {
    if (run.status === 'running') continue;
    const r = run.result ?? {};
    if (Number(r.checked ?? 0) > 0 || (run.status === 'success' && Number(r.due) === 0)) break;
    idle++;
  }
  if (idle >= CAMPS_IDLE_RUNS) {
    problems.push(`camps-refresh: checked no providers on the last ${idle} runs despite some due.`);
  }
  if (checked >= CAMPS_FAIL_MIN_CHECKED && failed / checked > CAMPS_FAIL_MAX_RATE) {
    problems.push(
      `camps-refresh: ${Math.round((failed / checked) * 100)}% of checks failed; see check_error in camp_providers.`
    );
  }

  // The providers the refresh looks after (WebTrac's catalog is refreshed by hand): not the ones
  // whose camps are all too far away to list, which the newest full run names (a run of named
  // providers, `--only`, skips none and lists none)
  const skipped =
    runs
      .map((run) => run.result?.outOfRange)
      .find((list): list is string[] => Array.isArray(list) && list.length > 0) ?? [];
  const [freshness] = await sql<{ total: number; stale: number; failing: number }[]>`
    select count(*)::int as total,
           count(*) filter (where greatest(checked_at, extracted_at)
                              < now() - make_interval(days => ${CAMPS_STALE_DAYS}))::int as stale,
           count(*) filter (where check_error is not null)::int as failing
    from camp_providers
    where not hidden and extraction_fingerprint is not null
      and extraction_fingerprint not like 'webtrac:%' and cardinality(urls) > 0
      and key <> all(${skipped})`;
  console.log(
    `Freshness:      ${freshness.stale} of ${freshness.total} providers unchecked for ${CAMPS_STALE_DAYS}+ days; ${freshness.failing} failing now`
  );
  // A provider none of whose own pages has been readable for two weeks: its site is probably gone
  const stuck = await sql<{ key: string; days: number; check_error: string }[]>`
    select key, check_error,
           (extract(epoch from (now() - greatest(checked_at, extracted_at))) / 86400)::int as days
    from camp_providers
    where not hidden and check_error is not null and key <> all(${skipped})
      and greatest(checked_at, extracted_at) < now() - make_interval(days => ${CAMPS_STUCK_DAYS})
    order by 3 desc`;
  if (stuck.length > 0) {
    console.log(`Unreadable for ${CAMPS_STUCK_DAYS}+ days (find a new page for it, or hide it):`);
    for (const row of stuck)
      console.log(`  ${row.key} (${row.days}d): ${row.check_error.slice(0, 110)}`);
  }
  // Camps the model couldn't settle when asked about them: they stay listed until someone looks
  const extracted = await sql<{ key: string; names: string[] | null }[]>`
    select distinct on (o->>'key') o->>'key' as key, o->'unexplained' as names
    from cron_job_runs, jsonb_array_elements(result->'outcomes') o
    where job_name = 'camps-refresh' and started_at > now() - interval '30 days'
      and jsonb_typeof(result->'outcomes') = 'array' and o->>'outcome' = 're-extracted'
    order by 1, started_at desc`;
  const unsettled = extracted.filter((row) => row.names?.length);
  if (unsettled.length > 0) {
    console.log("Camps still listed though their provider's newest extraction couldn't find them:");
    for (const { key, names } of unsettled) console.log(`  ${key}: ${names?.join(', ')}`);
  }
  if (freshness.total > 0 && freshness.stale / freshness.total > CAMPS_STALE_MAX_SHARE) {
    problems.push(
      `camps-refresh: ${freshness.stale} of ${freshness.total} camp providers unchecked for ${CAMPS_STALE_DAYS}+ days (pages unreadable from Vercel? try npx tsx scripts/camps/refresh.ts --apply).`
    );
  }
}

// Food truck schedules (lib/food-trucks/refresh.ts), three times a day. A source that fails keeps
// its old stops for a week, so nothing on the page shows it.
const FOOD_TRUCKS_MAX_AGE_HOURS = 14;

async function foodTrucks() {
  console.log(`\nFOOD TRUCKS — last ${DAYS} days`);
  hr();
  const [last] = await sql<{ age_hours: number | null }[]>`
    select (extract(epoch from (now() - max(started_at))) / 3600)::float8 as age_hours
    from cron_job_runs where job_name = 'food-trucks'`;
  if (last.age_hours === null) {
    console.log('(no food-trucks runs yet: not deployed?)');
    return;
  }
  if (last.age_hours > FOOD_TRUCKS_MAX_AGE_HOURS) {
    problems.push(`food-trucks: last run ${fmtAge(last.age_hours)} ago (runs 3x a day).`);
  }

  const runs = await sql<{ result: Record<string, unknown> | null }[]>`
    select result from cron_job_runs
    where job_name = 'food-trucks' and started_at > now() - make_interval(days => ${DAYS})
    order by started_at desc`;
  const failures = new Map<string, { n: number; error: string }>();
  const hadStops = new Set<string>();
  for (const run of runs) {
    for (const s of (run.result?.sources as
      | { key: string; ok: boolean; stops: number; error?: string }[]
      | undefined) ?? []) {
      if (s.stops > 0) hadStops.add(s.key);
      if (s.ok) continue;
      const prev = failures.get(s.key);
      // Newest first, so the first error seen is the latest
      failures.set(s.key, { n: (prev?.n ?? 0) + 1, error: prev?.error ?? s.error ?? 'unknown' });
    }
  }
  console.log(`Runs: ${runs.length}; stops read on the last one: ${runs[0]?.result?.stops ?? '?'}`);
  for (const [key, { n, error }] of failures) {
    console.log(`  ${key.padEnd(28)} failed x${n}: ${error.slice(0, 40)}`);
    problems.push(`Food truck source "${key}" failed ${n}x: ${error.slice(0, 60)}`);
  }

  // Empty can be true (winter, a schedule that ended), so only a source that lately had some counts
  const recent = await sql<{ source: string }[]>`
    select distinct source from food_truck_stops where stop_date > current_date - 30`;
  for (const { source } of recent) {
    if (runs.length < 2 || hadStops.has(source) || failures.has(source)) continue;
    console.log(`  ${source.padEnd(28)} 0 stops on every run, had some in the last 30 days`);
    problems.push(`Food truck source "${source}" read 0 stops on every run, and had some before.`);
  }

  // Names to add to data/food-trucks (often as an alias), or entries that aren't trucks at all
  for (const [what, name, key] of [
    ['Trucks', 'truck_name', 'truck_key'],
    ['Places', 'place_name', 'place_key'],
  ]) {
    const unmatched = await sql<{ name: string }[]>`
      select distinct ${sql(name)} || ' (' || source || ')' as name from food_truck_stops
      where ${sql(key)} is null and stop_date >= current_date order by 1`;
    if (unmatched.length > 0) {
      console.log(`${what} not in the directory: ${unmatched.map((row) => row.name).join(', ')}`);
    }
  }
}

async function main() {
  console.log('='.repeat(74));
  console.log(`CRON HEALTH  —  generated ${new Date().toISOString()}`);
  console.log('='.repeat(74));

  await jobSummary();
  await scrapeDetail();
  await staleSources();
  await verifyWork();
  await enrichment();
  await news();
  await campsRefresh();
  await foodTrucks();

  console.log('\n' + '='.repeat(74));
  if (problems.length === 0) {
    console.log('VERDICT: clean — no issues detected.');
  } else {
    console.log(`VERDICT: ${problems.length} thing(s) to look at:`);
    for (const p of problems) console.log(`  - ${p}`);
  }
  console.log('='.repeat(74) + '\n');

  await sql.end();
  process.exit(problems.length === 0 ? 0 : 1);
}

main().catch(async (e) => {
  console.error(e);
  await sql.end().catch(() => {});
  process.exit(1);
});
