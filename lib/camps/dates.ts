/**
 * /camps/dates: every camp sign-up date in order. Two sources, merged here (pure, so it's tested
 * without a database):
 *
 * - data/camps/dates.json, the dates parents set an alarm for, each read on the camp's own page.
 *   Edit that file to add or fix one. `date` with `month: true` is the last day of a month the
 *   camp named without a day.
 * - The camp directory, which the nightly refresh keeps current: public 2027 openings and deadlines
 *   a camp announced to the day, and the AI was sure of. The file wins for a provider it gives an
 *   opening for; a date the file only guesses at (`unsure`) gives way to one the refresh finds.
 */

import listed from '@/data/camps/dates.json';
import type { CampListItem } from '@/lib/db/queries/camps';
import { SITE_URL } from '@/lib/seo/site';
import { parseAsEastern } from '@/lib/utils/timezone';
import { formatDate, formatTime, isRemindable, isUnconfirmed, providerLabel } from './display';

/** A row of data/camps/dates.json. */
export interface ListedDate {
  id: string;
  name: string;
  /** Its page here: /camps/<slug>. */
  camp: string | null;
  type: 'day' | 'overnight';
  /** `open`: registration is open already. `news`: the camp posts its details that day. */
  kind: 'open' | 'opens' | 'deadline' | 'news';
  date: string | null;
  time?: string;
  month?: boolean;
  /** The camp hasn't said it for 2027. */
  unsure?: boolean;
  what: string;
  note: string | null;
  /** What to say once the date has passed and no opening is known: "No date yet" lists it. */
  later?: string;
  /** The camp's own page that says so. */
  url: string;
  /** The day that page was last read. */
  read: string;
}

export interface CampDate extends Omit<ListedDate, 'camp' | 'read' | 'time' | 'later'> {
  time: string | null;
  /** Its page on AVL GO, as a path. */
  href: string | null;
  read: string | null;
  /** From data/camps/dates.json, not the directory. */
  listed: boolean;
}

/** A camp with no 2027 opening date, and what's known ("Last year: February 9, 10 AM"). */
export interface WaitingCamp {
  id: string;
  name: string;
  href: string | null;
  type: 'day' | 'overnight';
  text: string;
}

export interface CampDates {
  /** Dates still ahead, soonest first. */
  ahead: CampDate[];
  /** Camps taking sign-ups now. */
  open: CampDate[];
  /** Camps to watch: no 2027 opening date posted. */
  waiting: WaitingCamp[];
}

type Camp = Pick<
  CampListItem,
  'slug' | 'providerKey' | 'providerName' | 'providerUrl' | 'confirmed' | 'checkedAt'
> & {
  card: Pick<
    CampListItem['card'],
    'name' | 'type' | 'camp_page_url' | 'registration' | 'last_year_registration_opened'
  >;
};

const campType = (type: string): 'day' | 'overnight' =>
  type === 'overnight' || type === 'pre_college' ? 'overnight' : 'day';

/** No sign-up opens in the small hours: such a time is a page's midnight ("January 6"), or its end. */
const statedTime = (time: string | null) =>
  !time || time < '05:00' || time === '23:59' ? null : time;

/** Names that say nothing beside the provider's. */
const GENERIC = /^(?:summer|day|summer day|summer camps?|day camps?)(?: camps?)?$/i;

/** "NC Arboretum: Discovery Camp": who runs it first, since that's what parents look for. */
function campName(camp: Camp): string {
  const provider = providerLabel(camp.providerName);
  const { name } = camp.card;
  if (GENERIC.test(name)) return provider;
  return name.toLowerCase().includes(provider.toLowerCase()) ? name : `${provider}: ${name}`;
}

/** An opening passes at its time (or, with none, when the day starts); the rest last the day. */
function hasPassed(row: Pick<CampDate, 'kind' | 'date' | 'time' | 'month'>, now: Date): boolean {
  if (!row.date) return true;
  if (row.kind === 'opens' && !row.month) {
    return now >= parseAsEastern(row.date, `${row.time ?? '00:00'}:00`);
  }
  return now > parseAsEastern(row.date, '23:59:59');
}

/** "A", "A and B", "A, B and 3 more" */
function nameList(names: string[]): string {
  if (names.length > 3) return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
  return names.length < 2
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** One entry per provider and date: a provider's six programs opening together are one line. */
function grouped<T extends { camp: Camp; date: string; time: string | null; kind: string }>(
  rows: T[]
): T[][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = [row.camp.providerKey, row.kind, row.date, row.time ?? ''].join('|');
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()];
}

function groupNames(camps: Camp[]) {
  const [first] = camps;
  const provider = providerLabel(first.providerName);
  return camps.length === 1
    ? {
        name: campName(first),
        href: `/camps/${first.slug}`,
        programs: null,
      }
    : {
        name: provider,
        href: `/camps?q=${encodeURIComponent(provider)}`,
        // A program's day version is a camp of its own: "TruthQuest (day)"
        programs: nameList([
          ...new Set(camps.map((camp) => camp.card.name.replace(/ \((?:half )?day\)$/, ''))),
        ]),
      };
}

const groupType = (group: { camp: Camp }[]) =>
  group.some(({ camp }) => campType(camp.card.type) === 'day') ? 'day' : 'overnight';

const byDate = (
  a: { date: string | null; time: string | null; name: string },
  b: { date: string | null; time: string | null; name: string }
) =>
  `${a.date} ${a.time ?? ''}`.localeCompare(`${b.date} ${b.time ?? ''}`) ||
  a.name.localeCompare(b.name);

export function campDates(
  camps: Camp[],
  now: Date,
  rows: ListedDate[] = listed as ListedDate[]
): CampDates {
  const bySlug = new Map(camps.map((camp) => [camp.slug, camp]));
  const providerOf = (row: ListedDate) => (row.camp && bySlug.get(row.camp)?.providerKey) || null;
  const isOpening = (row: ListedDate) =>
    row.kind === 'open' || (row.kind === 'opens' && !row.unsure);
  const providers = (wanted: ListedDate[]) =>
    new Set(wanted.flatMap((row) => providerOf(row) ?? []));
  const listedOpening = providers(rows.filter(isOpening));
  const listedDay = new Set(rows.map((row) => `${providerOf(row)}|${row.kind}|${row.date}`));
  const others = camps.filter((camp) => !listedOpening.has(camp.providerKey));

  const fromCamps = grouped(
    others.flatMap((camp) =>
      camp.card.registration
        .filter(
          (milestone) =>
            milestone.audience === 'public' &&
            (milestone.kind === 'opens' || milestone.kind === 'deadline') &&
            isRemindable(milestone) &&
            !isUnconfirmed(milestone, camp.confirmed) &&
            !listedDay.has(`${camp.providerKey}|${milestone.kind}|${milestone.date}`)
        )
        .map((milestone) => ({
          camp,
          kind: milestone.kind as 'opens' | 'deadline',
          date: milestone.date,
          time: statedTime(milestone.time),
        }))
    )
  ).map((group): CampDate => {
    const [{ camp, kind, date, time }] = group;
    const { name, href, programs } = groupNames(group.map((row) => row.camp));
    return {
      id: `${camp.slug}-${kind}-${date}`,
      name,
      href,
      type: groupType(group),
      kind,
      date,
      time,
      what: kind === 'opens' ? 'Registration opens' : 'Registration deadline',
      note: programs,
      url: camp.card.camp_page_url ?? camp.providerUrl ?? `${SITE_URL}${href}`,
      read: camp.checkedAt?.slice(0, 10) ?? null,
      listed: false,
    };
  });

  // Providers the directory has a 2027 opening for, however sure
  const known = new Set(
    camps
      .filter((camp) =>
        camp.card.registration.some(
          (milestone) =>
            milestone.audience === 'public' && milestone.kind === 'opens' && isRemindable(milestone)
        )
      )
      .map((camp) => camp.providerKey)
  );
  const fromList = rows
    .filter((row) => !(row.unsure && known.has(providerOf(row) ?? '')))
    .map(({ camp, time, ...row }) => ({
      ...row,
      time: time ?? null,
      listed: true,
      // A camp page that's gone (retired, hidden) isn't linked
      href: camp && (camps.length === 0 || bySlug.has(camp)) ? `/camps/${camp}` : null,
    }))
    .sort(byDate);

  // One line per camp that's open: said so, or its opening has come (the latest of several)
  const open = new Map<string, CampDate>();
  for (const row of fromList) {
    if (row.kind === 'open') open.set(row.name, row);
    if (row.kind === 'opens' && !row.unsure && !row.month && hasPassed(row, now)) {
      open.set(row.name, {
        ...row,
        kind: 'open',
        what: row.what.replace(/\bopens\b/, `opened ${formatDate(row.date!)}`),
      });
    }
  }

  const lastYear = grouped(
    others
      .filter((camp) => !known.has(camp.providerKey) && !providers(rows).has(camp.providerKey))
      .flatMap((camp) => {
        const last = camp.card.last_year_registration_opened;
        return last ? [{ camp, kind: 'opens', date: last.date, time: statedTime(last.time) }] : [];
      })
  )
    .map((group) => ({ group, ...groupNames(group.map((row) => row.camp)), ...group[0] }))
    .sort((a, b) => byDate(a, b))
    .map(({ group, name, href, date, time }): WaitingCamp => {
      const clock = formatTime(time);
      return {
        id: `${group[0].camp.slug}-last-year`,
        name,
        href,
        type: groupType(group),
        text: `Last year: ${formatDate(date)}${clock ? `, ${clock}` : ''}`,
      };
    });

  return {
    ahead: [...fromList, ...fromCamps]
      .filter((row) => row.kind !== 'open' && !hasPassed(row, now))
      .sort(byDate),
    open: [...open.values()].sort((a, b) => a.type.localeCompare(b.type)),
    waiting: [
      ...rows
        .filter((row) => row.later && !known.has(providerOf(row) ?? ''))
        .flatMap((row) => {
          const shown = fromList.find((other) => other.id === row.id);
          return shown && hasPassed(shown, now)
            ? [{ id: row.id, name: row.name, href: shown.href, type: row.type, text: row.later! }]
            : [];
        }),
      ...lastYear,
    ],
  };
}

/** "9 AM" when the camp gives one. */
export function dateTime(row: Pick<CampDate, 'time'>): string | null {
  return formatTime(row.time);
}

/** A calendar event's title and text for one date. */
export function calendarText(row: CampDate): { summary: string; description: string } {
  const what = row.what.charAt(0).toLowerCase() + row.what.slice(1);
  const untimed = row.kind === 'opens' && !row.time && !row.unsure;
  return {
    summary: `${row.name}: ${what}${untimed ? ' (time not stated)' : ''}`,
    description: [
      row.note,
      `Camp website: ${row.url}`,
      `All camp sign-up dates: ${SITE_URL}/camps/dates`,
      'Dates can change: check with the camp.',
    ]
      .filter(Boolean)
      .join('\n\n'),
  };
}
