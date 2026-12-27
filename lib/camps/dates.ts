/**
 * /camps/dates: every camp sign-up date in order. One list of dates is merged from two sources
 * (pure, so it's tested without a database), and the page's sections and the calendar are read off it:
 *
 * - data/camps/dates.json, the dates parents set an alarm for, each read on the camp's own page.
 *   Edit that file to add or fix one.
 * - The camp directory, which the nightly refresh keeps current: public (or lottery) 2027 openings,
 *   deadlines and closings a camp announced to the day, which the AI was sure of or Matt confirmed.
 *
 * A date both have is shown once, in the file's words. A guess (`unsure`) or a bare month gives way to
 * a day the directory has, and to a camp the directory says is open.
 */

import listed from '@/data/camps/dates.json';
import type { CampCard } from './contract';
import type { CampListItem } from '@/lib/db/queries/camps';
import { SITE_URL } from '@/lib/seo/site';
import { getDateStringEastern } from '@/lib/utils/timezone';
import {
  formatDate,
  formatTime,
  isApplicationDate,
  isRemindable,
  isUnconfirmed,
  providerLabel,
  registrationLine,
  upcomingUntil,
  validTime,
} from './display';

export type DateCampType = 'day' | 'overnight' | 'both';

/** A row of data/camps/dates.json. */
export interface ListedDate {
  id: string;
  name: string;
  /** The provider's key in the directory, which stays when one of its camp pages goes. */
  provider: string;
  /** Exact program slug, or null for a provider-wide announcement. */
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
  /** The last day, when it runs for more than one. */
  end?: string;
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

/** Fill a missing time on the exact public opening or closing we checked.
 * A provider-wide note or a guess never sets an alarm on an individual camp. */
export function withListedTimes(
  card: CampCard,
  provider: string,
  slug: string,
  rows: ListedDate[] = listed as ListedDate[]
): CampCard {
  if (!card.registration.length) return card;
  const times = rows.filter(
    (row) =>
      row.provider === provider &&
      row.camp === slug &&
      (row.kind === 'opens' || row.kind === 'deadline') &&
      validTime(row.time) &&
      !row.unsure &&
      !row.month
  );
  if (!times.length) return card;
  const registration = card.registration.map((milestone) => {
    if (milestone.audience !== 'public' || milestone.time || !isRemindable(milestone))
      return milestone;
    const kind = milestone.kind === 'closes' ? 'deadline' : milestone.kind;
    const match = times.find((row) => row.kind === kind && row.date === milestone.date);
    if (!match?.time) return milestone;
    return { ...milestone, time: match.time, precision: 'datetime' as const, url: match.url };
  });
  return { ...card, registration };
}

export interface CampDate extends Omit<
  ListedDate,
  'provider' | 'camp' | 'read' | 'time' | 'later'
> {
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
  /** What opens or closes: "Registration", "Lottery" or "Applications". */
  subject: string;
  kind: 'opens' | 'deadline' | 'closes';
  date: string;
  time: string | null;
}

interface DatedRow {
  row: CampDate;
  provider: string;
  camps: Camp[];
  /** What's known once the date passes, while the camp hasn't given one. */
  later?: string | null;
}

/** An opening or a deadline passes at its time; with none, or any other row, at the end of its day. */
function hasPassed(
  row: Pick<CampDate, 'kind' | 'date' | 'end' | 'time' | 'month'>,
  now: Date
): boolean {
  if (!row.date) return true;
  const timed = row.time && !row.month && (row.kind === 'opens' || row.kind === 'deadline');
  return (
    now >=
    upcomingUntil({
      date: timed ? row.date : (row.end ?? row.date),
      time: row.time,
      precision: timed ? 'datetime' : 'date',
      kind: row.kind === 'deadline' ? 'deadline' : 'opens',
    })
  );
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

const groupId = ({ camp, subject, kind, date, time }: CampRow) =>
  [
    camp.providerKey,
    subject !== 'Registration' && subject.toLowerCase(),
    kind,
    date,
    time?.replace(':', ''),
  ]
    .filter(Boolean)
    .join('-');

const providerHref = (camp: Camp) =>
  `/camps?q=${encodeURIComponent(providerLabel(camp.providerName))}`;

function describe(camps: Camp[]) {
  const [camp] = camps;
  const provider = providerLabel(camp.providerName);
  const overnight = camps.filter(({ card }) =>
    ['overnight', 'pre_college'].includes(card.type)
  ).length;
  const type: DateCampType =
    overnight === 0 ? 'day' : overnight === camps.length ? 'overnight' : 'both';
  if (camps.length === 1) {
    return { name: campName(camp), href: `/camps/${camp.slug}`, type, programs: null };
  }
  // A program's day version is a camp of its own: "TruthQuest (day)"
  const names = camps.map(({ card }) => card.name.replace(/ \((?:half )?day\)$/, ''));
  const programs = [...new Set(names)].filter((name) => name !== provider);
  return {
    name: provider,
    href: providerHref(camp),
    type,
    programs: nameList(programs) || null,
  };
}

function subjectOf({ audience, text }: Camp['card']['registration'][number]): string {
  if (audience === 'lottery') return 'Lottery';
  return text && isApplicationDate(text) ? 'Applications' : 'Registration';
}

function whatHappens({ subject, kind }: CampRow): string {
  if (subject !== 'Applications') return `${subject} ${kind}`;
  if (kind === 'deadline') return 'Application deadline';
  return kind === 'opens' ? 'Applications open' : 'Applications close';
}

function directoryRow(
  camps: Camp[],
  row: Pick<CampDate, 'id' | 'kind' | 'date' | 'time' | 'what'>
): DatedRow {
  const [camp] = camps;
  const { programs: note, ...rest } = describe(camps);
  const url = camp.card.camp_page_url ?? camp.providerUrl ?? `${SITE_URL}${rest.href}`;
  const read = camp.checkedAt ? getDateStringEastern(new Date(camp.checkedAt)) : null;
  return {
    provider: camp.providerKey,
    camps,
    row: { ...row, ...rest, note, url, read, listed: false },
  };
}

/** How long a hand-checked "open now" stands with nothing in the directory to back it. */
const OPEN_FOR_DAYS = 90;

export function campDates(
  camps: Camp[],
  now: Date,
  rows: ListedDate[] = listed as ListedDate[]
): CampDates {
  const ofProvider = new Map<string, Camp[]>();
  for (const camp of camps)
    ofProvider.set(camp.providerKey, [...(ofProvider.get(camp.providerKey) ?? []), camp]);
  const statusOf = new Map(
    camps.map((camp) => [camp, registrationLine(camp.card, camp.confirmed, now).status])
  );
  const isOpen = (camp: Camp) => ['open', 'opened'].includes(statusOf.get(camp)!);
  /** Full, waitlisted, closed or over. */
  const isFull = (camp: Camp) => statusOf.get(camp) === 'full';
  const allFull = (cards: Camp[]) => cards.length > 0 && cards.every(isFull);
  /** The programs that say they're taking sign-ups, with or without a date. */
  const saysOpen = (camp: Camp) => statusOf.get(camp) === 'open';
  const isGuess = (row: ListedDate) => !!row.unsure || !!row.month;

  const directory = camps.flatMap((camp) =>
    camp.card.registration.flatMap((milestone): CampRow[] => {
      const { audience, kind, date } = milestone;
      if (kind !== 'opens' && kind !== 'deadline' && kind !== 'closes') return [];
      if (audience !== 'public' && audience !== 'lottery') return [];
      if (!isRemindable(milestone) || isUnconfirmed(milestone, camp.confirmed)) return [];
      return [{ camp, subject: subjectOf(milestone), kind, date, time: milestone.time }];
    })
  );
  const sameDay = (row: ListedDate, other: CampRow) =>
    !isGuess(row) &&
    row.provider === other.camp.providerKey &&
    (!row.camp || row.camp === other.camp.slug) &&
    row.kind === (other.kind === 'closes' ? 'deadline' : other.kind) &&
    row.date === other.date;
  const opening = new Set(directory.filter(({ kind }) => kind === 'opens').map(({ camp }) => camp));
  const settled = (camp: Camp) => opening.has(camp) || saysOpen(camp);
  /** A public closing or deadline has passed since then. */
  const closedSince = (cards: Camp[], day: string, time: string | null = null) =>
    directory.some(
      (other) =>
        cards.includes(other.camp) &&
        other.kind !== 'opens' &&
        (other.date > day || (other.date === day && !!time && !!other.time && other.time > time)) &&
        hasPassed({ ...other, kind: 'deadline' }, now)
    );

  // Every date, once. `camps` are the directory cards a row stands for
  const dates: DatedRow[] = [
    ...rows.flatMap((listedRow): DatedRow[] => {
      const { provider, camp, time, later, ...row } = listedRow;
      const cards = (ofProvider.get(provider) ?? []).filter((c) => !camp || c.slug === camp);
      const known = cards.some(settled);
      if (isGuess(listedRow) && known) return [];
      const match = directory.find((other) => sameDay(listedRow, other) && other.time);
      return [
        {
          provider,
          camps: cards,
          later: known || allFull(cards) ? null : later,
          row: {
            ...row,
            time: time ?? match?.time ?? null,
            href: cards.length
              ? describe(cards).href
              : camp && camps.length === 0
                ? `/camps/${camp}`
                : null,
            listed: true,
          },
        },
      ];
    }),
    ...grouped(directory.filter((other) => !rows.some((row) => sameDay(row, other)))).map(
      (group) => {
        const [{ kind, date, time }] = group;
        return directoryRow(
          group.map(({ camp }) => camp),
          {
            id: groupId(group[0]),
            kind: kind === 'opens' ? 'opens' : 'deadline',
            date,
            time,
            what: whatHappens(group[0]),
          }
        );
      }
    ),
  ].sort((a, b) => byDate(a.row, b.row));

  // One line per camp that said it's open or whose opening has come, the latest of several
  const open = new Map<string, DatedRow>();
  const staleBefore = getDateStringEastern(new Date(now.getTime() - OPEN_FOR_DAYS * 86400000));
  for (const dated of dates) {
    const { row, provider, camps: cards } = dated;
    const opened =
      row.kind === 'open' ||
      (row.kind === 'opens' && !row.unsure && !row.month && hasPassed(row, now));
    if (!opened) continue;
    // A hand-checked one also stands with no program saying it's open, unless they all say they're
    // full, or registration has closed since, or it has no date and nobody has checked in a while
    const stands = row.listed
      ? cards.some(saysOpen) ||
        ((!!row.date || row.read! >= staleBefore) &&
          !allFull(cards) &&
          !closedSince(cards, row.date ?? row.read!, row.time))
      : cards.some(isOpen);
    if (!stands) continue;
    const what = row.date
      ? row.what.replace(/\bopens?\b/, `opened ${formatDate(row.date)}`)
      : row.what;
    // Two subsets of the same provider can have the same display name.
    const key = JSON.stringify([row.listed, provider, row.name, cards.map((c) => c.slug).sort()]);
    open.set(key, { ...dated, row: { ...row, kind: 'open', what } });
  }
  // A hand-checked row takes precedence only for the programs it covers.
  const listedOpen = new Set(
    [...open.values()].flatMap(({ row, camps }) => (row.listed ? camps : []))
  );
  for (const [key, entry] of open) {
    if (entry.row.listed) continue;
    const remaining = entry.camps.filter((camp) => isOpen(camp) && !listedOpen.has(camp));
    if (!remaining.length) open.delete(key);
    else if (remaining.length !== entry.camps.length)
      open.set(key, directoryRow(remaining, entry.row));
  }
  // Programs that say they're open with no date to say so
  const inOpen = new Set([...open.values()].flatMap(({ camps }) => camps));
  for (const [provider, cards] of ofProvider) {
    const programs = cards.filter((camp) => saysOpen(camp) && !inOpen.has(camp));
    if (programs.length === 0) continue;
    const what = 'Registration is open now';
    const row = { id: `${provider}-open`, kind: 'open' as const, date: null, time: null, what };
    open.set(row.id, directoryRow(programs, row));
  }

  const lastYear = grouped(
    camps.flatMap((camp): CampRow[] => {
      const last = camp.card.last_year_registration_opened;
      if (
        !last ||
        settled(camp) ||
        rows.some(
          (row) => row.provider === camp.providerKey && (!row.camp || row.camp === camp.slug)
        )
      )
        return [];
      // Open, opened or full already, or with a date the AI wasn't sure of: not waiting for one
      if (statusOf.get(camp) !== 'not_announced') return [];
      return [{ camp, subject: 'Registration', kind: 'opens', date: last.date, time: last.time }];
    })
  )
    .map((group) => ({
      ...describe(group.map(({ camp }) => camp)),
      id: `last-year-${groupId(group[0])}`,
      ...group[0],
    }))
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
    open: [...open.values()]
      .map(({ row }) => row)
      // Day camps first, and the ones checked by hand before the rest
      .sort(
        (a, b) =>
          Number(a.type === 'overnight') - Number(b.type === 'overnight') ||
          Number(b.listed) - Number(a.listed)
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
