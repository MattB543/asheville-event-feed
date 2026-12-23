/**
 * /camps/dates: every camp sign-up date in order. One list of dates is merged from two sources
 * (pure, so it's tested without a database), and the page's sections and the calendar are read off it:
 *
 * - data/camps/dates.json, the dates parents set an alarm for, each read on the camp's own page.
 *   Edit that file to add or fix one.
 * - The camp directory, which the nightly refresh keeps current: public 2027 openings, deadlines and
 *   closings a camp announced to the day, which the AI was sure of or Matt confirmed.
 *
 * The file's opening for a provider wins over the directory's. A guess (`unsure`) or a bare month
 * gives way to a day the directory has.
 */

import listed from '@/data/camps/dates.json';
import type { CampListItem } from '@/lib/db/queries/camps';
import { SITE_URL } from '@/lib/seo/site';
import { parseAsEastern } from '@/lib/utils/timezone';
import {
  formatDate,
  formatTime,
  isRemindable,
  isUnconfirmed,
  providerLabel,
  registrationLine,
} from './display';

export type DateCampType = 'day' | 'overnight' | 'both';

/** A row of data/camps/dates.json. */
export interface ListedDate {
  id: string;
  name: string;
  /** Its page here: /camps/<slug>. */
  camp: string | null;
  type: DateCampType;
  /**
   * `open`: registration is open already. `opens`: it opens for everyone. `early`: it opens for
   * some families (returning campers, those who asked for a time), so it never reads "open now".
   * `news`: the camp posts its details that day.
   */
  kind: 'open' | 'opens' | 'early' | 'deadline' | 'news';
  /** With `month`, the last day of a month the camp named without a day. */
  date: string | null;
  time?: string;
  month?: boolean;
  /** The camp hasn't said it for 2027: shown as "may open", never put in a calendar. */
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
  type: DateCampType;
  text: string;
}

export interface CampDates {
  /** Dates still ahead, soonest first. */
  ahead: CampDate[];
  /** Camps taking sign-ups now. */
  open: CampDate[];
  /** Camps to watch: no 2027 opening date posted. */
  waiting: WaitingCamp[];
  /** Every date a camp announced to the day, past ones too, so they stay in a subscriber's calendar. */
  calendar: CampDate[];
}

type Camp = Pick<
  CampListItem,
  'slug' | 'providerKey' | 'providerName' | 'providerUrl' | 'confirmed' | 'checkedAt' | 'card'
>;

interface CampRow {
  camp: Camp;
  kind: 'opens' | 'deadline' | 'closes';
  date: string;
  time: string | null;
}

/** No sign-up opens in the small hours: such a time is a page's midnight ("January 6"), or its end. */
const openingTime = (time: string | null) =>
  !time || time < '05:00' || time === '23:59' ? null : time;

/** An opening passes at its time (or, with none, as its day starts), a deadline at its time or end of day. */
function hasPassed(row: Pick<CampDate, 'kind' | 'date' | 'time' | 'month'>, now: Date): boolean {
  if (!row.date) return true;
  if (row.month) return now > parseAsEastern(row.date, '23:59:59');
  if (row.kind === 'opens') return now >= parseAsEastern(row.date, `${row.time ?? '00:00'}:00`);
  if (row.kind === 'deadline' && row.time) return now > parseAsEastern(row.date, `${row.time}:59`);
  return now > parseAsEastern(row.date, '23:59:59');
}

const byDate = (
  a: { date: string | null; time: string | null; name: string },
  b: { date: string | null; time: string | null; name: string }
) =>
  `${a.date ?? ''} ${a.time ?? ''}`.localeCompare(`${b.date ?? ''} ${b.time ?? ''}`) ||
  a.name.localeCompare(b.name);

/** "A", "A and B", "A, B and 3 more" */
function nameList(names: string[]): string {
  if (names.length > 3) return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
  return names.length < 2
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Names that say nothing beside the provider's. */
const GENERIC = /^(?:summer|day|summer day|summer camps?|day camps?)(?: camps?)?$/i;

/** "NC Arboretum: Discovery Camp": who runs it first, since that's what parents look for. */
function campName(camp: Camp): string {
  const provider = providerLabel(camp.providerName);
  const { name } = camp.card;
  if (GENERIC.test(name)) return provider;
  return name.toLowerCase().includes(provider.toLowerCase()) ? name : `${provider}: ${name}`;
}

/** One group per provider and date: its six programs opening together are one line. */
function grouped(rows: CampRow[]): CampRow[][] {
  const groups = new Map<string, CampRow[]>();
  for (const row of rows) {
    const key = groupId(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()];
}

const groupId = ({ camp, kind, date, time }: CampRow) =>
  [camp.providerKey, kind, date, time?.replace(':', '')].filter(Boolean).join('-');

function describe(group: CampRow[]) {
  const [{ camp }] = group;
  const provider = providerLabel(camp.providerName);
  const overnight = group.filter(({ camp: { card } }) =>
    ['overnight', 'pre_college'].includes(card.type)
  ).length;
  const type: DateCampType =
    overnight === 0 ? 'day' : overnight === group.length ? 'overnight' : 'both';
  if (group.length === 1) {
    return { name: campName(camp), href: `/camps/${camp.slug}`, type, programs: null };
  }
  // A program's day version is a camp of its own: "TruthQuest (day)"
  const programs = group.map((row) => row.camp.card.name.replace(/ \((?:half )?day\)$/, ''));
  return {
    name: provider,
    href: `/camps?q=${encodeURIComponent(provider)}`,
    type,
    programs: nameList([...new Set(programs)]),
  };
}

const WHAT = {
  opens: 'Registration opens',
  deadline: 'Registration deadline',
  closes: 'Registration closes',
};

export function campDates(
  camps: Camp[],
  now: Date,
  rows: ListedDate[] = listed as ListedDate[]
): CampDates {
  const bySlug = new Map(camps.map((camp) => [camp.slug, camp]));
  const providerOf = (row: ListedDate) => (row.camp && bySlug.get(row.camp)?.providerKey) || null;
  const isGuess = (row: ListedDate) => !!row.unsure || !!row.month;
  // What the file settles: providers it has an opening for, and the exact days it has
  const settled = new Set(
    rows
      .filter((row) => row.kind === 'open' || (row.kind === 'opens' && !isGuess(row)))
      .map(providerOf)
  );
  const listedDays = new Set(
    rows.filter((row) => !isGuess(row)).map((row) => `${providerOf(row)} ${row.kind} ${row.date}`)
  );

  const campRows = camps.flatMap((camp) =>
    camp.card.registration.flatMap((milestone): CampRow[] => {
      const { kind, date } = milestone;
      if (kind !== 'opens' && kind !== 'deadline' && kind !== 'closes') return [];
      if (milestone.audience !== 'public' || !isRemindable(milestone)) return [];
      if (isUnconfirmed(milestone, camp.confirmed)) return [];
      if (kind === 'opens' && settled.has(camp.providerKey)) return [];
      if (listedDays.has(`${camp.providerKey} ${kind} ${date}`)) return [];
      return [
        { camp, kind, date, time: kind === 'opens' ? openingTime(milestone.time) : milestone.time },
      ];
    })
  );
  const opening = new Set(
    campRows.filter(({ kind }) => kind === 'opens').map(({ camp }) => camp.providerKey)
  );

  // Every date, once. `camps` are the directory cards a row stands for
  const dates: Array<{ row: CampDate; camps: Camp[]; later?: string }> = [
    ...rows
      .filter((row) => !(isGuess(row) && opening.has(providerOf(row) ?? '')))
      .map(({ camp, time, later, ...row }) => {
        const card = camp ? bySlug.get(camp) : undefined;
        return {
          row: {
            ...row,
            time: time ?? null,
            // A camp page that's gone (retired, hidden) isn't linked
            href: card || (camp && camps.length === 0) ? `/camps/${camp}` : null,
            listed: true,
          },
          camps: card ? [card] : [],
          later: opening.has(card?.providerKey ?? '') ? undefined : later,
        };
      }),
    ...grouped(campRows).map((group) => {
      const [{ camp, kind, date, time }] = group;
      const { name, href, type, programs } = describe(group);
      return {
        row: {
          id: groupId(group[0]),
          name,
          href,
          type,
          kind: kind === 'opens' ? ('opens' as const) : ('deadline' as const),
          date,
          time,
          what: WHAT[kind],
          note: programs,
          url: camp.card.camp_page_url ?? camp.providerUrl ?? `${SITE_URL}${href}`,
          read: camp.checkedAt?.slice(0, 10) ?? null,
          listed: false,
        },
        camps: group.map((row) => row.camp),
      };
    }),
  ].sort((a, b) => byDate(a.row, b.row));

  // One line per camp that said it's open or whose opening has come, the latest of several, until
  // its directory card says it's full, closed or over
  const open = new Map<string, CampDate>();
  for (const { row, camps: cards } of dates) {
    const isOpen =
      row.kind === 'open' ||
      (row.kind === 'opens' && !row.unsure && !row.month && hasPassed(row, now));
    if (!isOpen) continue;
    const over =
      cards.length > 0 &&
      cards.every(
        ({ card, confirmed }) => registrationLine(card, confirmed, now).tone === 'closed'
      );
    if (over) open.delete(row.name);
    else {
      open.set(row.name, {
        ...row,
        kind: 'open',
        what: row.date ? row.what.replace('opens', `opened ${formatDate(row.date)}`) : row.what,
      });
    }
  }

  const listedProviders = new Set(rows.map(providerOf));
  const lastYear = grouped(
    camps.flatMap((camp): CampRow[] => {
      const last = camp.card.last_year_registration_opened;
      if (!last || opening.has(camp.providerKey) || listedProviders.has(camp.providerKey))
        return [];
      return [{ camp, kind: 'opens', date: last.date, time: openingTime(last.time) }];
    })
  )
    .map((group) => ({ ...describe(group), id: `last-year-${groupId(group[0])}`, ...group[0] }))
    .sort(byDate)
    .map(
      ({ id, name, href, type, date, time }): WaitingCamp => ({
        id,
        name,
        href,
        type,
        text: ['Last year: ' + formatDate(date), formatTime(time)].filter(Boolean).join(', '),
      })
    );

  return {
    ahead: dates.map(({ row }) => row).filter((row) => row.kind !== 'open' && !hasPassed(row, now)),
    open: [...open.values()].sort(
      (a, b) => Number(a.type === 'overnight') - Number(b.type === 'overnight')
    ),
    waiting: [
      ...dates.flatMap(({ row, later }) =>
        later && hasPassed(row, now)
          ? [{ id: row.id, name: row.name, href: row.href, type: row.type, text: later }]
          : []
      ),
      ...lastYear,
    ],
    calendar: dates.map(({ row }) => row).filter(hasReminder),
  };
}

/** A day the camp announced: a guess or a bare month never becomes a calendar event. */
export function hasReminder(row: CampDate): boolean {
  return row.date !== null && !row.month && !row.unsure;
}

/** "9 AM" when the camp gives one. */
export function dateTime(row: Pick<CampDate, 'time'>): string | null {
  return formatTime(row.time);
}

/** A calendar event's title and text for one date. */
export function calendarText(row: CampDate): { summary: string; description: string } {
  const what = row.what.charAt(0).toLowerCase() + row.what.slice(1);
  const untimed = (row.kind === 'opens' || row.kind === 'early') && !row.time;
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
