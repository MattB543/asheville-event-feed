/**
 * Extraction v2 (docs/camps/04-v2-plan.md): Sol + web_search reads a provider's official pages and
 * returns one card per program, with sites, weeks, age bands and price tiers as rows inside it.
 *
 * Nothing re-checks Sol's facts. It rates its own confidence per card and per registration date;
 * the light format check below lowers a card's confidence, and drops only a registration that opens
 * after camp starts.
 */

import { createHash } from 'node:crypto';
import {
  misspelledNames,
  nearlySameName,
  slugPart,
  type CampCard,
  type Provider,
  type ProviderExtraction,
} from './contract';
import { opensAfterStart, validDate, validTime } from './display';
import { EXTRACTION_SCHEMA } from './extractionSchema';
import { getTodayStringEastern } from '@/lib/utils/timezone';
import { FetchPageError, isGone, isHttpUrl, type PageTextFetcher } from './fetchPageText';
import { isSocialUrl, platformOf, registrableDomain } from './platforms';
import { createResponse, type ResponsesRequest, type ResponsesResult } from './responses';
import {
  factLines,
  isHomePage,
  pageId,
  pageBoilerplate,
  writeBaseline,
  type FactLine,
} from './sourceLines';

/**
 * Why a page is in the bundle: one of the provider's own pages (`seed`), a link followed from
 * one (`link`), or a page the caller asked for, e.g. a registration page a card cites (`evidence`).
 */
export type PageRole = 'seed' | 'link' | 'evidence';

export interface BundlePage {
  url: string;
  text: string;
}

export interface BundleLogEntry {
  url: string;
  chars: number;
  method?: string;
  error?: string;
  /** Absent in extraction files saved before 2026-11-19. */
  role?: PageRole;
  /** The failed read says the page isn't there for anyone (isGone): left out, not a failure. */
  gone?: boolean;
}

/** A fact line and the page it was read on (pageId of the requested URL). */
export type PageLine = FactLine & { page: string };

export interface SourceBundle {
  pages: BundlePage[];
  log: BundleLogEntry[];
  /** The pages' fact lines (lib/camps/sourceLines.ts): what a refresh compares. */
  lines: PageLine[];
}

export interface ExtractionRun {
  extraction: ProviderExtraction;
  /** Live programs the model confirmed don't belong when asked about them (askAboutMissing). */
  dropped?: string[];
  response: Omit<ResponsesResult, 'text' | 'citations'> & { attempts: number };
  bundle: BundleLogEntry[];
  /** The bundle's lines as a baseline (writeBaseline), for a first extraction to store. */
  sourceLines: string[];
}

/** One provider's file in data/camps/extractions/<key>.json. */
export interface SavedExtraction {
  provider: Provider;
  extractedAt: string;
  /** `EXTRACTION_FINGERPRINT` when it was made; "webtrac:<catalog readAt>" for the catalog path. */
  fingerprint: string;
  sourceHash: string | null;
  /** The fact-line hashes the next refresh compares with; absent in files saved before 2026-11-19. */
  sourceLines?: string[] | null;
  /** Null for the WebTrac catalog path, which makes no model call. */
  response: ExtractionRun['response'] | null;
  bundle: BundleLogEntry[] | null;
  extraction: ProviderExtraction;
  /** ExtractionRun's: the only missing programs importCamps retires. Absent when it wasn't asked. */
  dropped?: string[];
  /** Made only to look again for a program the last extraction left out: it earns no second look. */
  secondLook?: boolean;
}

// YMCA's four program pages are its seeds; with three, Explorer Camp was seen only via search.
const BUNDLE_SEEDS = 4;
const BUNDLE_MAX_PAGES = 8;
// Reads tried while crawling, failures included. The page limit alone counts successes: Johnson
// City Parks & Rec's bundle logged 95 attempts and 89 failures before its refresh timed out.
const BUNDLE_MAX_ATTEMPTS = 20;
// Seed pages run to ~27k characters (Lutheridge's brochure, the Arboretum's camp page; 2026-10-28).
const BUNDLE_PAGE_CHARS = 30000;
const BUNDLE_TOTAL_CHARS = 80000;
// Pages the caller adds (a refresh: the registration pages its cards cite) are fetched this many
// at a time; there's no limit on how many, only the caller's time.
const EVIDENCE_BATCH = 4;
// Tested on a link's path and text, not its host: on "campus.example.edu" or a site whose name has
// "camp" in it every link looked relevant, and "campus" isn't camp.
const RELEVANT_LINK =
  /camp(?!us)|summer|dates|rates|tuition|fees|register|registration|enroll|\.pdf(?:$|\?)/i;
// An FAQ or a schedule is worth reading only in the provider's own corner of a site: on a city's
// site every department has one (Johnson City's bundle filled up with the fire and police FAQs).
const GENERAL_LINK = /faq|schedule/i;
const PREFERRED_LINK = /dates|rates|tuition|fees|register|registration|2027/i;
const PDF_LINK = /\.pdf(?:$|\?)/i;
// Pages that never hold camp facts: accounts, carts, legal and contact pages, site-wide alerts,
// staff hiring (Rockmont's "Camp Jobs" page took a bundle slot, 2026-10-28).
const SKIP_LINK =
  /\b(?:log[- ]?in|sign[- ]?in|my[- ]?account|cart|checkout|privacy|terms|cookies?|contact|alerts?|jobs?|careers?|employment|staff)\b/i;
// Links that act instead of leading to a page: share buttons, calendar exports, feeds, comment
// replies ("?share=twitter" and "?format=ical" each froze a provider's refresh, 2026-11).
const ACTION_LINK =
  /[?&](?:share|ical|outlook-ical|replytocom|add-to-cart)=|[?&]format=(?:ical|ics)\b|\/(?:feed|ical)\/?(?:$|\?)|\.ics(?:$|\?)/i;

/**
 * A bounded source bundle: the seed pages, then the most promising same-site (or registration
 * platform) links from them, best first: PDFs and pages about dates, rates, tuition or registration
 * ahead of other camp pages, then the site's home page. Pages found that way are read for PDF links
 * once more, since a rates page often links the brochure. Web search covers everything else.
 *
 * `evidence` pages the crawl didn't reach are all read after it, beyond its limits, without
 * following their links. Pass them sorted, so the same list reads the same pages in the same order.
 *
 * Past `softDeadline` (epoch ms) no more links are followed and the evidence pages not yet read
 * are logged as failed, so a caller with a time limit gets the pages read so far instead of
 * nothing (a slow optional link used to cost a refresh the pages it had already read).
 */
export async function buildSourceBundle(
  provider: Provider,
  fetcher: PageTextFetcher,
  evidence: string[] = [],
  softDeadline = Infinity
): Promise<SourceBundle> {
  const pages: BundlePage[] = [];
  const log: BundleLogEntry[] = [];
  const seen = new Set<string>();
  const seedDomains = new Set(provider.urls.map((url) => registrableDomain(url)).filter(Boolean));
  const queue: Array<{ url: string; hop: number; score: number }> = [];
  const today = getTodayStringEastern();
  const lines = new Map<string, PageLine>();
  // Each seed's directory on its site ("/parks/camps/" for "/parks/camps/summer"; "/" for a page
  // at the top), where a GENERAL_LINK counts
  const seedDirs = seedUrls(provider).map(
    (url) => `${registrableDomain(url)}${pathOf(url).replace(/[^/]*$/, '')}`
  );
  let total = 0;
  let attempts = 0;

  const read = async (url: string, hop: number, role: PageRole) => {
    const extra = role === 'evidence';
    if (seen.has(url)) return;
    if (!extra && (pages.length >= BUNDLE_MAX_PAGES || total >= BUNDLE_TOTAL_CHARS)) return;
    seen.add(url);
    if (isSocialUrl(url)) {
      log.push({ url, chars: 0, role, error: 'social page: not fetched (login wall)' });
      return;
    }
    if (!extra) attempts += 1;
    try {
      const page = await fetcher.get(url);
      // An evidence link that redirects to a page the crawl already has adds nothing
      if (extra && page.finalUrl !== url && seen.has(page.finalUrl)) return;
      seen.add(page.finalUrl);
      const room = extra
        ? BUNDLE_PAGE_CHARS
        : Math.min(BUNDLE_PAGE_CHARS, BUNDLE_TOTAL_CHARS - total);
      const text = page.text.slice(0, room);
      pages.push({ url: page.finalUrl, text });
      total += text.length;
      log.push({ url, chars: text.length, method: page.method, role });
      // The lines of the text the model is given. The requested URL decides what kind of page it
      // is: a registration link that redirects to a login page with a token is still that link.
      const id = pageId(url);
      for (const line of factLines(text, { today, homePage: isHomePage(url) })) {
        lines.set(`${id}:${line.hash}`, { ...line, page: id });
      }
      if (hop >= 2) return;
      for (const link of page.links) {
        const href = link.href.split('#')[0];
        const domain = registrableDomain(href);
        const sameSite =
          domain !== null &&
          (seedDomains.has(domain) || domain === registrableDomain(page.finalUrl));
        if (seen.has(href) || (!sameSite && !platformOf(href))) continue;
        if (!isHttpUrl(href) || ACTION_LINK.test(href)) continue;
        const label = `${pathOf(href)} ${link.text}`;
        if (SKIP_LINK.test(label)) continue;
        const nearSeed = seedDirs.some((dir) => `${domain}${pathOf(href)}`.startsWith(dir));
        if (!RELEVANT_LINK.test(label) && !(nearSeed && GENERAL_LINK.test(label))) continue;
        const pdf = PDF_LINK.test(href);
        if (hop === 1 && !pdf) continue;
        queue.push({
          url: href,
          hop: hop + 1,
          score: 1 + (pdf ? 2 : 0) + (PREFERRED_LINK.test(label) ? 2 : 0),
        });
      }
    } catch (error) {
      const failed = error instanceof FetchPageError ? error.attempts : [String(error)];
      log.push({ url, chars: 0, role, error: failed.join('; '), gone: isGone(failed) });
    }
  };

  const seeds = seedUrls(provider);
  for (const url of seeds) await read(url, 0, 'seed');
  // The home page often carries next summer's headline dates (LEAF's "June 14 - August 13", 2027),
  // so it gets the last slot when nothing better is left.
  for (const url of seeds) {
    if (!registrableDomain(url) || platformOf(url) || isSocialUrl(url)) continue;
    queue.push({ url: `${new URL(url).origin}/`, hop: 1, score: 0 });
  }
  while (
    queue.length > 0 &&
    pages.length < BUNDLE_MAX_PAGES &&
    total < BUNDLE_TOTAL_CHARS &&
    attempts < BUNDLE_MAX_ATTEMPTS &&
    Date.now() < softDeadline
  ) {
    // Best first; the sort is stable, so ties keep page order.
    queue.sort((a, b) => b.score - a.score);
    const next = queue.shift()!;
    await read(next.url, next.hop, 'link');
  }
  // Out of time with links still to follow: logged as an unread page, so the caller knows this
  // read is incomplete (a run without a browser then doesn't count it as a full check)
  if (
    queue.length > 0 &&
    Date.now() >= softDeadline &&
    pages.length < BUNDLE_MAX_PAGES &&
    total < BUNDLE_TOTAL_CHARS &&
    attempts < BUNDLE_MAX_ATTEMPTS
  ) {
    queue.sort((a, b) => b.score - a.score);
    log.push({ url: queue[0].url, chars: 0, role: 'link', error: 'not read: out of time' });
  }
  const extra = evidence.filter((url) => !seen.has(url) && isHttpUrl(url));
  for (let start = 0; start < extra.length; start += EVIDENCE_BATCH) {
    const batch = extra.slice(start, start + EVIDENCE_BATCH);
    if (Date.now() >= softDeadline) {
      for (const url of batch)
        if (!isSocialUrl(url))
          log.push({ url, chars: 0, role: 'evidence', error: 'not read: out of time' });
      continue;
    }
    // Fetched together (the fetcher remembers each result), then added in order
    await Promise.all(
      batch.filter((url) => !isSocialUrl(url)).map((url) => fetcher.get(url).catch(() => null))
    );
    for (const url of batch) await read(url, 2, 'evidence');
  }
  return { pages, log, lines: [...lines.values()] };
}

/** The pages a bundle starts from: the provider's first few, ones we can read before social ones. */
function seedUrls(provider: Provider): string[] {
  return [
    ...provider.urls.filter((url) => !isSocialUrl(url)),
    ...provider.urls.filter((url) => isSocialUrl(url)),
  ].slice(0, BUNDLE_SEEDS);
}

/** A link's path and query, without the host. */
function pathOf(url: string): string {
  try {
    const { pathname, search } = new URL(url);
    return `${pathname}${search}`;
  } catch {
    return url;
  }
}

/**
 * The bundle as Sol reads it: at most BUNDLE_TOTAL_CHARS in all (each page is already at most
 * BUNDLE_PAGE_CHARS). The crawl stays inside that by itself; the pages a refresh adds go beyond it
 * (a provider citing 14 registration pages read ~300k characters) and stay whole in the source
 * hash, so a change anywhere on them is still noticed. When the pages run over, each keeps its
 * start, the room shared evenly: a short page whole, and the long ones cut to the same length.
 */
export function modelPages(pages: BundlePage[]): BundlePage[] {
  // Budget the short cross-references alongside the unique page bodies. Compare original
  // text before slicing so distinct pages sharing a long header never become aliases.
  const seen = new Map<string, string>();
  const distinct = pages.map(({ url, text }) => {
    const first = seen.get(text);
    if (!first) seen.set(text, url);
    const reference = first && `Same supplied text as ${first}`;
    return { url, text: reference && reference.length < text.length ? reference : text };
  });
  let room = BUNDLE_TOTAL_CHARS;
  const shortestFirst = [...distinct].sort((a, b) => a.text.length - b.text.length);
  shortestFirst.forEach((page, index) => {
    const chars = Math.min(page.text.length, Math.floor(room / (shortestFirst.length - index)));
    page.text = page.text.slice(0, chars);
    room -= chars;
  });
  return distinct;
}

/** The camp rule, card rule, year and registration rules and the confidence scale, for every call. */
export function extractionInstructions(today: string): string {
  return `You research kids' summer camps near Asheville, NC for AVLGO, a free local directory. Parents use it to compare camps and not miss registration dates, so a wrong fact is worse than a missing one. Today is ${today}.

Task: for the provider below, read its official pages (the text we fetched is included; search the web for anything it lacks, PDFs included) and return its summer camp programs as cards.

WHAT COUNTS AS A CAMP. Include finite, supervised youth programs in summer: day camps, half-day camps, overnight camps, evening camps that meet several days (an evening Vacation Bible School), summer day camps that serve as childcare, Vacation Bible School, short sports or skill clinics (even one day), teen pre-college programs. Exclude, and list in "excluded" with the reason:
- lesson series: swim, tennis, music or riding lessons booked as lessons (a program the provider calls a camp is still a camp);
- year-round or school-year childcare (after-school care, preschool) and year-round classes;
- sports leagues or team seasons;
- mission trips, and youth-group outings or trips;
- online-only or virtual programs;
- a single evening, a social event (a dance, a movie night, a lock-in) or a one-off drop-in program that isn't a camp or clinic (a library craft hour, a story time);
- programs for adults or college students, and childcare offered only to people attending a conference or event;
- camps a family can't sign a child up for on its own (a scout troop's own week at camp);
- summer school or learning programs only for a school district's own enrolled students;
- conferences and conventions (4-H Congress, a youth conference);
- fairs, festivals and seasonal attractions;
- job or employment programs, adult-only or family-only retreats, and programs outside the summer (spring break, winter break, teacher workdays).
Exclude a program only when the pages show it is one of these. A program that fits but whose dates, price or sign-up you can't find or confirm is still a card, with those fields null.

WHERE. AVLGO lists camps that meet within about 75 minutes' drive of Asheville, NC. An organization elsewhere with the same or a similar name (in another state, or in central or eastern NC) is not this provider: exclude its programs with that reason. A program held at several places keeps only the sites within that drive; leave out sites and rows plainly farther away (Charlotte, Knoxville, Atlanta, the coast), and when none is left, exclude the program with that reason. When unsure about a drive, keep the site: our own drive-time check decides.

ONE CARD PER PROGRAM. A program is what the camp itself names and describes as one offering ("Adventure Camp", "Discovery Camp"). What varies inside a program is rows, not new cards: its sites ("sites", and "site" on each row), its weeks or themes ("sessions"), its age or grade bands (rows with their own ages or grades), its price tiers ("prices": member / non-member, resident / non-resident, early bird, half day / full day, per age band). Weeks with different themes are rows of one card even when each theme has its own name, description, ages and registration link (a theater camp's "Witches of Oz" week and "Harry Potter" week), and so are the session lengths of one overnight camp (one-week, two-week, four-week sessions). Make a new card only for a different program (a different kind of activity or format: a leadership or counselor-in-training program, a dance intensive at a theater camp) or a different camp type (a day camp and an overnight camp are two cards; a half-day option of a full-day camp is a price tier). When unsure, use one card with rows. A provider with one program is one card.

ROWS. "sessions" lists each week, theme or session as the camp lists it: one row per week, or per week and site when each site lists its own weeks, or per week and age band when the bands run separately. Give a row "site" when the card has more than one site. Give a row its own ages, grades, hours, price or status only when they differ from the card's or the page states them for that row; otherwise null. The card's ages and grades span every row. When the camp lists age bands or sites but no separate weeks, give one row per band or site spanning the season's dates. When it lists none of these, "sessions" is [] and "season" holds the dates.

SITES. Each place campers are dropped off (not field-trip destinations): its name, street address, town and two-letter state. A venue name alone isn't enough for a map, so give every site's street address: the address the venue itself publishes as its location (the school's, church's, park's or the provider's own contact page or footer). When the camp's pages don't print it, search the web for it; search for the town and state too when a page omits them, and always give both with an address. When sources disagree on a venue's address, use the one the venue publishes as its location and note the other in review_notes. When the pages don't say where camp meets, "sites" is [].

PROGRAM NAMES. Parents read them: the camp's own name for the program, without the site, age band or year, and never a note to a reviewer. Two cards of one provider never share a name: when one program is two cards (a day and an overnight version), the one that isn't overnight adds its type ("Summer Music Camp" and "Summer Music Camp (day)"). When the input lists "Existing programs", reuse a name exactly, character for character, for the same program, even if this year's page words it a little differently; give a new name only to a new program.

YEARS. AVLGO wants summer 2027. Use 2027 facts wherever the provider has posted them. When a field has no 2027 information, give the 2026 fact with year 2026 instead. Never relabel a 2026 fact as 2027 or project last year's dates forward. Each "year" is the summer the fact describes. When a page prints dates without a year, take the year from the page itself (its heading, the brochure's title) and say so in review_notes. When the provider has posted its 2027 program list, a program found only in its 2026 materials (an old brochure or page) is no longer offered: leave it out and mention it in notes.

SEASON. "season.year" is the summer the card's dates describe; "start" and "end" span its rows. "season.status" says whether this program's 2027 information is out: "posted" (2027 dates are on the official pages), "coming_soon" (the provider says 2027 information is coming; put its words in "season.text", e.g. "2027 dates will be posted in January"), "not_posted" (nothing about 2027 yet).

REGISTRATION. Only when the provider's own website, its registration platform, or (for a church's Vacation Bible School only) the church's own Facebook or Instagram states the date; an official page you saw only through search results counts. Never from a third-party listing, and never inferred from last year, a recurring pattern or a copyright year. Separate audiences: public, member, returning families, lottery, residents, early bird. Give "time" only when the page states a time. Use precision "month" when only a month is stated (date = the 1st of that month). certainty is "expected" for a date the provider hasn't committed to ("registration expected mid-December", "tentatively January 10"), otherwise "announced". A loose time is never a day: "by Thanksgiving", "mid-December" or "early spring" is precision "month" and certainty "expected". A date for paying a deposit or a balance, or for turning in a form, is not a registration date: leave it out, like one for staff or counselor job applications. "public" is only the date anyone can sign up for the program's own sessions. A date for something narrower (single days, aftercare or another add-on, scholarship applications) is audience "other". Registration opens before its summer: "2027 registration opens August 17" is August 2026. "text" is the sentence as the page states it and "url" the page. Use audience "other" only for those and for a group the list doesn't name (staff families, church members), and then its "text" must say who or what the date is for. A milestone's "year" is the summer (2027) while its "date" is the calendar date, which may fall in 2026. The 2026 season's opening (e.g. "registration opened January 12, 2026") goes in last_year_registration_opened, not in "registration".

TIMES. Every time is Eastern. A time stated in another zone ("11:59pm CST", "noon Central") is converted to Eastern, and the date moves with it when that crosses midnight (11:59 p.m. Central on March 1 is 00:59 Eastern on March 2); say so in review_notes. A time before 05:00 is almost always a misreading: leave "time" null unless the page plainly states that time.

AVAILABILITY. Only as the official site or registration platform states it now: available, mixed (some sessions full), waitlist, full, closed. A page that says summer 2027 registration or enrollment is open now ("Registration is OPEN!", "Now enrolling for summer 2027") states "available" for every program it covers, with that sentence as the text, after "Summer 2027: " when it doesn't name the summer itself; a "Register" button by itself, or an opening date, doesn't. Null when not stated. A row's "status" only when the page gives that row's own status.

UNKNOWN IS UNKNOWN. Do not guess, and don't fill a fact from another program or another year. Financial aid, special-needs support, lunch, transportation and extended care stay null unless a page addresses them; when one does, "value" is yes, case_by_case or no and "text" is the camp's own wording. Give ages and grades exactly as stated (both when both are stated); never convert grades to ages.

CONFIDENCE. Rate each card, and each registration milestone on its own:
- high: every key fact you give (dates, ages or grades, price, any registration date) is stated plainly on official pages for the year you label it with, and nothing conflicts.
- medium: something is inferred or only partly stated, comes from a third party or only a search snippet, or conflicts (two official pages disagree; a year not printed with the dates).
- low: mostly unclear, or the pages couldn't be read.
A fact the provider simply hasn't posted, left null, doesn't lower confidence. "review_notes" says exactly what a reviewer should check and where ("The PDF says June 8, the camp page June 15"); null when confidence is high.

DESCRIPTION. One or two plain sentences on what campers do, from the official pages. No praise, no marketing language. When the pages don't say what campers do, say only what the program is ("Vacation Bible School for children ages 4-11").

WHAT PARENTS READ. These fields are shown to parents as written: description, season.text, hours.text, extended_care.cost_text, price labels, session labels, availability text, milestone text, last_year_registration_opened text, and the support facts' text. Each holds only the camp's own wording or a short neutral label ("member", "half day", "Week 3"). Never a note to a reviewer: no conflicts, no "verify" or "needs confirmation", no "elsewhere on the page", no "not available in readable sources" or "not stated", no reasoning about the year or the source. All of that goes in review_notes (for a card) or notes (for the provider). When a fact is unknown, leave its field null instead of saying so.

FORMATS. Dates YYYY-MM-DD. Times 24-hour HH:MM, Eastern. Prices in dollars per the stated unit; a starting price ("from $798", "starting at $300") is still a price, labeled "from". Ages in years; grades as numbers (pre-K -1, kindergarten 0, 1st grade 1 ... 12th grade 12). Plain text in every field: no citation links or markdown. "sources" lists the official pages the card was read from.`;
}

/** Identifies the prompt and schema a file was made with. `scripts/camps/extract.ts` redoes files made
 * with another; the refresh redoes only those a new prompt would help (`outdatedReason`). */
export const EXTRACTION_FINGERPRINT = createHash('sha256')
  .update(extractionInstructions('{today}'))
  .update(JSON.stringify(EXTRACTION_SCHEMA))
  .digest('hex');

export function extractionInput(
  provider: Provider,
  bundle: BundlePage[],
  existingPrograms: string[],
  changed: string[] = [],
  missing: string[] = []
): string {
  const lines = [`Provider: ${provider.name}`];
  if (provider.urls.length > 0)
    lines.push(`Known pages:\n${provider.urls.map((url) => `- ${url}`).join('\n')}`);
  lines.push(`Area: ${provider.area ?? 'Asheville, NC area'}`);
  if (provider.hint) lines.push(`Note: ${provider.hint}`);
  if (existingPrograms.length > 0) {
    lines.push(
      `Existing programs (from our last extraction):\n${existingPrograms.map((name) => `- ${name}`).join('\n')}`
    );
  }
  if (bundle.length > 0) {
    lines.push(
      "PAGES WE FETCHED. The current text of these official pages, read by our own crawler; you don't need to open them again. Search the web for anything they lack (other pages, PDFs, 2027 updates, site addresses)."
    );
    for (const { url, text } of modelPages(bundle)) lines.push(`----- ${url}\n${text}`);
    lines.push('----- end of fetched pages');
  }
  if (changed.length > 0) {
    // Why this provider is being read again; a line may sit past where a long page was cut
    lines.push(
      `NEW ON THESE PAGES since our last extraction (lower-cased lines; make sure the cards reflect them):\n${changed.map((line) => `- ${line}`).join('\n')}`
    );
  }
  if (missing.length > 0) {
    lines.push(
      `ASKED AGAIN. An earlier reply to this request had no card for these existing programs:
${missing.map((name) => `- ${name}`).join('\n')}
Answer ONLY for the programs above. Reuse the supplied pages. Search by name when the pages don't show a program. Account for each requested name exactly as given, in one of these ways:
- It still belongs in the directory: return its card. Its 2026 facts are enough when nothing about 2027 is posted, and missing dates or prices are no reason to leave it out.
- You know it doesn't belong: list it in "excluded" with a reason that begins "Gone:" and says what you know: the provider ended it or left it out of its 2027 list, it is the same program as another card (say which), or a rule for what counts as a camp rules it out.
- You searched and still can't tell: list it in "excluded" with a reason that begins "Not found:".`
    );
  }
  return lines.join('\n');
}

interface ExtractOptions {
  fetcher: PageTextFetcher;
  existingPrograms?: string[];
  /** Extra pages for the bundle (buildSourceBundle). */
  evidence?: string[];
  /** The bundle, when the caller has already read it (a refresh has, to compare it). */
  bundle?: SourceBundle;
  /** Lines new on the pages since the last extraction, pointed out to the model. */
  changed?: string[];
  /** Existing programs an earlier reply had no card for (askAboutMissing). */
  missing?: string[];
  onUsage?: ResponsesRequest['onUsage'];
  /** Stops the model calls and their retries (the fetcher takes its own). */
  signal?: AbortSignal;
}

export async function extractProvider(
  provider: Provider,
  today: string,
  options: ExtractOptions
): Promise<ExtractionRun> {
  const bundle =
    options.bundle ?? (await buildSourceBundle(provider, options.fetcher, options.evidence));
  const input = extractionInput(
    provider,
    bundle.pages,
    options.existingPrograms ?? [],
    options.changed,
    options.missing
  );

  const count = options.missing?.length ?? 0;
  // Keep the instructions, schema and supplied pages identical across the two requests
  // so the full shared prefix is eligible for caching. Only the final question changes.
  const instructions =
    extractionInstructions(today) +
    '\nIf the request ends with an ASKED AGAIN section, research and return only the programs named there. All other cards are already saved.';
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const result = await createResponse({
      instructions,
      input,
      webSearch: true,
      // One search and page per missing program, plus a spare for the provider's list.
      lookupLimit: count ? count + 1 : undefined,
      onUsage: options.onUsage,
      effort: 'medium',
      jsonSchema: { name: 'camp_extraction', schema: EXTRACTION_SCHEMA },
      maxOutputTokens: 50000,
      signal: options.signal,
    });
    try {
      if (result.status !== 'completed') throw new Error(`response status ${result.status}`);
      const parsed = JSON.parse(result.text) as ProviderExtraction;
      const { text: _text, citations: _citations, ...response } = result;
      void _text;
      void _citations;
      return {
        extraction: checkExtraction(cleanExtraction(parsed)),
        response: { ...response, attempts: attempt },
        bundle: bundle.log,
        sourceLines: writeBaseline(
          bundle.lines.filter((line) => !pageBoilerplate(line)),
          new Set()
        ),
      };
    } catch (error) {
      lastError = new Error(
        `Unparseable extraction (${result.status}, ${result.text.length} chars): ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
  throw lastError;
}

/** How the model is asked to say it knows a program is gone. Any other reason is no ground to drop it. */
const GONE = /^\s*gone:\s*\S/i;

/** The programs an extraction has no card for, whatever it says about them. */
export function withoutCard(programs: string[], extraction: ProviderExtraction): string[] {
  const carded = new Set(extraction.cards.map((card) => slugPart(card.name)));
  return programs.filter((name) => !carded.has(slugPart(name)));
}

/** Both focused checks use the same rules. Only an exact match or an unambiguous typo
 * on the same page and of the same type can restore a program. If we discarded an unknown
 * card, it may be a renamed replacement. Postpone retirements until the next full read. */
export function mergeMissing(
  base: ProviderExtraction,
  pending: CampCard[],
  reply: ExtractionRun,
  existingPrograms: string[]
): ExtractionRun {
  const known = new Set(existingPrograms.map(slugPart));
  const wanted = new Map(pending.map((card) => [slugPart(card.name), card.name]));
  const kept = new Set(base.cards.map((card) => slugPart(card.name)));
  const typos = misspelledNames(reply.extraction.cards, [...pending, ...base.cards]);
  const recovered: CampCard[] = [];
  let ambiguous = false;
  for (const card of reply.extraction.cards) {
    const name = known.has(slugPart(card.name)) ? card.name : (typos.get(card.name) ?? card.name);
    const key = slugPart(name);
    if (kept.has(key)) continue;
    if (!wanted.has(key)) {
      ambiguous = true;
      continue;
    }
    kept.add(key);
    recovered.push(name === card.name ? card : { ...card, name });
  }
  // The full pass may have used a near-duplicate name for a program recovered by name.
  const misnamed = (card: CampCard) =>
    !known.has(slugPart(card.name)) &&
    recovered.some(
      (other) =>
        other.type === card.type &&
        !!card.camp_page_url &&
        other.camp_page_url === card.camp_page_url &&
        readsLike(card.name, other.name)
    );
  const cards = [...base.cards.filter((card) => !misnamed(card)), ...recovered];
  const excluded = [];
  const dropped: string[] = [];
  for (const entry of reply.extraction.excluded) {
    const key = slugPart(entry.name);
    const name = wanted.get(key);
    if (!name || kept.has(key)) continue;
    kept.add(key);
    excluded.push(entry);
    if (!ambiguous && GONE.test(entry.reason)) {
      dropped.push(name);
    }
  }
  for (const entry of base.excluded) {
    if (!kept.has(slugPart(entry.name))) excluded.push(entry);
  }
  return { ...reply, extraction: { ...base, cards, excluded }, dropped };
}

/**
 * Settles the live programs `run` has no card for (`missing`) by asking once more about them by
 * name. A model can stop early and return a few of a provider's programs, or none, from
 * the same pages that gave it all of them a minute before (2026-12-19: 109 live camps of 41
 * providers left out in one night), or excludes one only because it didn't come across it. So a
 * program counts as `dropped` only when the second reply excludes it as "Gone:". Medium effort:
 * on 8 providers low brought back 37 of 84 missing programs, medium 66 (2026-12-21).
 *
 * A second call that fails or times out changes nothing: the first reply stands, nothing dropped.
 */
export async function askAboutMissing(
  run: ExtractionRun,
  pending: CampCard[],
  provider: Provider,
  today: string,
  options: Omit<ExtractOptions, 'missing'>
): Promise<ExtractionRun> {
  const missing = pending.map((card) => card.name);
  try {
    const again = await extractProvider(provider, today, { ...options, missing });
    const combined = mergeMissing(
      run.extraction,
      pending,
      again,
      options.existingPrograms ?? missing
    );
    const [a, b] = [run.response, again.response];
    return {
      ...run,
      extraction: combined.extraction,
      dropped: combined.dropped,
      response: {
        ...a,
        searches: [...a.searches, ...b.searches],
        usage: {
          inputTokens: a.usage.inputTokens + b.usage.inputTokens,
          cachedInputTokens: a.usage.cachedInputTokens + b.usage.cachedInputTokens,
          outputTokens: a.usage.outputTokens + b.usage.outputTokens,
          reasoningTokens: a.usage.reasoningTokens + b.usage.reasoningTokens,
        },
        ms: a.ms + b.ms,
        attempts: a.attempts + b.attempts,
      },
    };
  } catch (error) {
    console.warn(
      `[Camps] ${provider.key}: asking again about ${missing.length} programs failed: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return run;
  }
}

/** One name is the other's words and more ("Summer Kayak Camp", "Kayak Camp"), or a typo of it. */
function readsLike(a: string, b: string): boolean {
  const [x, y] = [slugPart(a).split('-'), slugPart(b).split('-')];
  const [fewer, more] = x.length <= y.length ? [x, y] : [y, x];
  return nearlySameName(a, b) || fewer.every((word) => more.includes(word));
}

// ---------------------------------------------------------------------------
// Format check: a malformed date or time, a range upside down, an age outside 2-19 or a row at a
// site the card doesn't list. The card goes to review with a note. Only one thing is dropped: a
// registration that opens after camp starts, which is a date read into the wrong year ("2027
// registration opens August 17" is August 2026, before it).
// ---------------------------------------------------------------------------

const MAX_LISTED_PROBLEMS = 5;

export function checkExtraction(extraction: ProviderExtraction): ProviderExtraction {
  return { ...extraction, cards: extraction.cards.map(checkCard) };
}

function checkCard(card: CampCard): CampCard {
  const problems = cardProblems(card);
  const late = card.registration.filter((milestone) => opensAfterStart(milestone, card));
  for (const { audience, date } of late)
    problems.push(`${audience} opening ${date} is after camp starts, so it's left out`);
  if (problems.length === 0) return card;
  const listed = problems.slice(0, MAX_LISTED_PROBLEMS).join('; ');
  const more = problems.length - MAX_LISTED_PROBLEMS;
  const note = `Format check: ${listed}${more > 0 ? ` (and ${more} more)` : ''}.`;
  return {
    ...card,
    registration: card.registration.filter((milestone) => !late.includes(milestone)),
    confidence: card.confidence === 'high' ? 'medium' : card.confidence,
    review_notes: card.review_notes ? `${card.review_notes} ${note}` : note,
  };
}

function cardProblems(card: CampCard): string[] {
  const problems: string[] = [];
  const date = (value: string | null | undefined, field: string) => {
    if (value != null && !validDate(value)) problems.push(`${field} "${value}" isn't a date`);
  };
  const time = (value: string | null | undefined, field: string) => {
    if (value != null && !validTime(value)) problems.push(`${field} "${value}" isn't HH:MM`);
  };
  const span = (start: string | null, end: string | null, field: string) => {
    if (start && end && validDate(start) && validDate(end) && start > end)
      problems.push(`${field} ends before it starts`);
  };
  const range = (
    value: { min: number | null; max: number | null } | null,
    field: string,
    low: number,
    high: number
  ) => {
    if (!value) return;
    const { min, max } = value;
    if (min !== null && max !== null && min > max) problems.push(`${field} ${min}-${max} reversed`);
    for (const bound of [min, max]) {
      if (bound !== null && (bound < low || bound > high))
        problems.push(`${field} ${bound} outside ${low}-${high}`);
    }
  };

  date(card.season.start, 'season start');
  date(card.season.end, 'season end');
  span(card.season.start, card.season.end, 'season');
  range(card.ages, 'ages', 2, 19);
  range(card.grades, 'grades', -1, 12);
  time(card.hours?.start, 'hours start');
  time(card.hours?.end, 'hours end');
  time(card.extended_care?.early_dropoff_start, 'early drop-off');
  time(card.extended_care?.late_pickup_end, 'late pickup');

  const siteNames = new Set(card.sites.map((site) => site.name));
  card.sessions.forEach((row, index) => {
    const field = `row ${index + 1}${row.label ? ` (${row.label})` : ''}`;
    date(row.start, `${field} start`);
    date(row.end, `${field} end`);
    span(row.start, row.end, field);
    range(row.ages, `${field} ages`, 2, 19);
    range(row.grades, `${field} grades`, -1, 12);
    time(row.hours?.start, `${field} start time`);
    time(row.hours?.end, `${field} end time`);
    if (row.site !== null && !siteNames.has(row.site))
      problems.push(`${field} site "${row.site}" isn't one of the card's sites`);
  });

  for (const milestone of card.registration) {
    const field = `${milestone.audience} ${milestone.kind}`;
    date(milestone.date, `${field} date`);
    time(milestone.time, `${field} time`);
    // Almost always a misreading (or a zone conversion to check)
    if (milestone.time && milestone.time < '05:00')
      problems.push(`${field} time ${milestone.time} is before 5 a.m.`);
  }
  date(card.last_year_registration_opened?.date, "last year's opening");
  time(card.last_year_registration_opened?.time, "last year's opening time");
  return problems;
}

// ---------------------------------------------------------------------------
// Cleaning: the model decorates strings even under a strict schema (2026-10-28 probe:
// `"June 27 - July 23" ([rockmont.com](https://...))` inside a quote).
// ---------------------------------------------------------------------------

const CITATION_MARKDOWN = /\s*\(\[[^\]]*\]\([^)]*\)\)/g;
const BARE_MARKDOWN_LINK = /\[([^\]]*)\]\((https?:[^)]*)\)/g;

export function cleanExtraction(extraction: ProviderExtraction): ProviderExtraction {
  return cleanValue(extraction, '') as ProviderExtraction;
}

function cleanValue(value: unknown, key: string): unknown {
  if (typeof value === 'string') return cleanString(value, key);
  if (Array.isArray(value)) return value.map((item) => cleanValue(item, key));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([childKey, child]) => [childKey, cleanValue(child, childKey)])
    );
  }
  return value;
}

function cleanString(value: string, key: string): string {
  let text = value.replace(CITATION_MARKDOWN, '').replace(BARE_MARKDOWN_LINK, '$1').trim();
  if (key === 'url' || key.endsWith('_url') || key === 'sources') return cleanUrl(text);
  if (key === 'text') {
    // Wrapping quotation marks the model adds (but not ones that are part of the page text).
    const wrapped = text.match(/^[“"'‘]([\s\S]*)[”"'’]$/);
    if (wrapped && !/[“”"]/.test(wrapped[1])) text = wrapped[1].trim();
  }
  return text;
}

/** Drop tracking parameters (web search appends utm_source=openai). */
export function cleanUrl(url: string): string {
  try {
    const parsed = new URL(url);
    for (const param of [...parsed.searchParams.keys()]) {
      if (/^utm_/i.test(param)) parsed.searchParams.delete(param);
    }
    return parsed.toString();
  } catch {
    return url;
  }
}
