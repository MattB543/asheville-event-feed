import { addDays } from '@/lib/food-trucks/hours';
import { getTodayStringEastern } from '@/lib/utils/timezone';
import { askForBullets } from './bullets';
import { mergedSince } from './github';
import { hogql } from './posthog';

/** A week moved this much, both as a share and in visitors, before it's worth a post */
const NOTABLE_SHARE = 0.2;
const NOTABLE_VISITORS = 200;
const MOVERS = 6;

export interface Mover {
  name: string;
  before: number;
  after: number;
}

export interface TrafficWeeks {
  /** Monday to Sunday, Eastern */
  before: { start: string; end: string; visitors: number };
  after: { start: string; end: string; visitors: number };
  pages: Mover[];
  sources: Mover[];
}

/** The last full Monday-to-Sunday week (Eastern) and the one before it */
export function lastTwoWeeks(today: string): { start: string; middle: string; end: string } {
  const sinceMonday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  const monday = addDays(today, -sinceMonday);
  return { start: addDays(monday, -14), middle: addDays(monday, -7), end: addDays(monday, -1) };
}

export function isNotable({ before, after }: TrafficWeeks): boolean {
  const change = after.visitors - before.visitors;
  return (
    Math.abs(change) >= NOTABLE_VISITORS &&
    before.visitors > 0 &&
    Math.abs(change) / before.visitors >= NOTABLE_SHARE
  );
}

export async function readTrafficWeeks(today = getTodayStringEastern()): Promise<TrafficWeeks> {
  const { start, middle, end } = lastTwoWeeks(today);
  const day = `toDate(toTimeZone(timestamp, 'America/New_York'))`;
  const pageviews = `event = '$pageview' AND properties.$host = 'www.avlgo.com' AND ${day} BETWEEN toDate('${start}') AND toDate('${end}')`;
  const eventPage = `match(properties.$pathname, '^/events/.*-20[0-9][0-9]-')`;
  // Crawlers posing as desktop Chrome open event pages only, with no referrer, so a visitor counts
  // once they came from a link, used a phone or opened any other page
  const people = `SELECT person_id FROM events WHERE ${pageviews} GROUP BY person_id HAVING max(properties.$referring_domain != '$direct') OR max(properties.$device_type != 'Desktop') OR max(NOT ${eventPage})`;
  const within = `${pageviews} AND person_id IN (${people})`;
  const split = `uniqIf(person_id, ${day} < toDate('${middle}')) AS before, uniqIf(person_id, ${day} >= toDate('${middle}')) AS after`;
  const movers = async (column: string): Promise<Mover[]> =>
    (
      await hogql(
        `SELECT ${column} AS name, ${split} FROM events WHERE ${within} GROUP BY name ORDER BY abs(after - before) DESC LIMIT ${MOVERS}`
      )
    ).map(([name, before, after]) => ({
      name: typeof name === 'string' && name ? name : '(none)',
      before: Number(before),
      after: Number(after),
    }));

  const [[totals], pages, sources] = await Promise.all([
    hogql(`SELECT ${split} FROM events WHERE ${within}`),
    // Event pages one at a time are thousands of rows of one or two visitors, so they count as one
    movers(
      `replaceRegexpOne(properties.$pathname, '^/([^/]+)/[^/]*-20[0-9][0-9]-[0-9][0-9]-[0-9][0-9][^/]*$', '/\\\\1/(each one)')`
    ),
    movers('properties.$referring_domain'),
  ]);
  return {
    before: { start, end: addDays(middle, -1), visitors: Number(totals[0]) },
    after: { start: middle, end, visitors: Number(totals[1]) },
    pages,
    sources,
  };
}

const number = (n: number) => n.toLocaleString('en-US');
const percent = (before: number, after: number) =>
  before === 0
    ? 'new'
    : `${after >= before ? '+' : ''}${Math.round(((after - before) / before) * 100)}%`;
const shortDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
const moverLine = ({ name, before, after }: Mover) =>
  `${name}: ${number(before)} → ${number(after)} (${percent(before, after)})`;

/** The numbers, written by code so none are made up */
export function trafficFacts(weeks: TrafficWeeks): string {
  const { before, after } = weeks;
  const direction = after.visitors >= before.visitors ? 'up' : 'down';
  return [
    `*Traffic ${direction} ${percent(before.visitors, after.visitors).replace(/^[+-]/, '')} last week* (${shortDate(after.start)} - ${shortDate(after.end)})`,
    `${number(after.visitors)} visitors, from ${number(before.visitors)} the week before.`,
    '',
    '*Pages that moved most*',
    ...weeks.pages.map(moverLine),
    '',
    '*Where visitors came from*',
    ...weeks.sources.map(moverLine),
  ].join('\n');
}

const SYSTEM = `You help the two people who run AVL GO, a website listing events, food trucks,
camps and news in Asheville, NC, understand a change in their weekly traffic.

Given visitor counts for two weeks, the pages and referring sites that moved most, and the
changes they shipped, give 1 to 3 likely causes, most likely first. Each is one short line
starting with "• ". Point to the numbers that support it. Consider the time of year (holidays,
school breaks, the tourist season, local news) as well as their changes. Say "maybe" or "likely",
never state a guess as fact, and don't repeat the numbers you were given. Reply with the lines only.`;

/** Claude's guesses at why, or null when it gives nothing usable */
export async function guessCauses(weeks: TrafficWeeks, facts: string): Promise<string | null> {
  // Without the list Claude can still weigh the time of year
  const shipped = await mergedSince(`${weeks.before.start}T00:00:00Z`).catch((error) => {
    console.warn('[Traffic] Merged PRs unavailable:', error);
    return [];
  });
  const changes = shipped.length
    ? shipped.map((pr) => `- ${pr.mergedAt.slice(0, 10)}: ${pr.title}`).join('\n')
    : '(none found)';
  return askForBullets(
    SYSTEM,
    `${facts}\n\nChanges shipped from ${weeks.before.start} on:\n${changes}`
  );
}
