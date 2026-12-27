import { addDays } from '@/lib/food-trucks/hours';
import { getTodayStringEastern } from '@/lib/utils/timezone';
import { hogql } from './posthog';

/** A week moved this much, both as a share and in visitors, before it's worth a post */
const NOTABLE_SHARE = 0.2;
const NOTABLE_VISITORS = 100;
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
  const pageviews = `event = '$pageview' AND properties.$host = 'www.avlgo.com' AND ${day} BETWEEN toDate('${start}') AND toDate('${end}') AND {filters}`;
  const split = `uniqIf(person_id, ${day} < toDate('${middle}')) AS before, uniqIf(person_id, ${day} >= toDate('${middle}')) AS after`;
  const movers = async (column: string): Promise<Mover[]> =>
    (
      await hogql(
        `SELECT ${column} AS name, ${split} FROM events WHERE ${pageviews} GROUP BY name ORDER BY abs(after - before) DESC LIMIT ${MOVERS}`
      )
    ).map(([name, before, after]) => ({
      name: typeof name === 'string' && name ? name : '(none)',
      before: Number(before),
      after: Number(after),
    }));

  const [[totals], pages, sources] = await Promise.all([
    hogql(`SELECT ${split} FROM events WHERE ${pageviews}`),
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

/** The Slack post: visitors, then the pages and referring sites that moved most */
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
