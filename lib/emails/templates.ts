/**
 * The emails people sign up for without an account: the confirmation, and the one message that
 * carries a person's alerts, the Thursday picks and what's new in the Top 30 together.
 */

import { env } from '@/lib/config/env';
import { escapeHtml, formatEasternDate, formatEasternTime } from '@/lib/notifications/emailHtml';
import { DEFAULT_EVENT_IMAGE, nextImageSrc } from '@/lib/utils/eventImages';
import { formatDateEastern, getDateStringEastern } from '@/lib/utils/timezone';
import { generateEventUrl } from '@/lib/utils/slugify';
import { venueLine } from '@/lib/utils/venueName';
import { PICKS_PER_DAY, type PickList, type ThursdayPick } from './picks';

export interface Email {
  subject: string;
  htmlBody: string;
  textBody: string;
}

export interface EmailEvent {
  id: string;
  title: string;
  startDate: Date;
  timeUnknown?: boolean | null;
  location: string | null;
  organizer: string | null;
  price: string | null;
  imageUrl: string | null;
  description: string | null;
  aiSummary: string | null;
}

export interface AlertSection {
  label: string;
  /** Empty when the email had no room left for any */
  events: { event: EmailEvent; otherDates: { startDate: Date }[] }[];
  /** New events past the ones shown */
  more: number;
  /** The feed with the alert's filters on */
  path: string;
}

export interface EmailContents {
  thursday: ThursdayPick[];
  sections: AlertSection[];
  /** Different new events across the sections. One can be behind the links of two */
  total: number;
  /** New to the list since their last one, best first, with each one's place in it */
  top30: { event: EmailEvent; rank: number }[];
  /** Nothing left out: their first one */
  wholeTop30: boolean;
}

const LINK = 'color: #0871aa; text-decoration: underline;';
const TEXT = 'margin: 0 0 16px; color: #374151; font-size: 16px; line-height: 1.6;';

export const manageUrl = (token: string) => `${env.NEXT_PUBLIC_APP_URL}/emails/manage?t=${token}`;

const eventUrl = (event: EmailEvent) =>
  generateEventUrl(event.title, event.startDate, event.id, env.NEXT_PUBLIC_APP_URL);

function when(event: EmailEvent): string {
  const date = formatEasternDate(event.startDate);
  return event.timeUnknown ? date : `${date} at ${formatEasternTime(event.startDate)}`;
}

/** "Friday, Jan 8 at 7:00 PM · Grey Eagle · $20" */
function detailLine(event: EmailEvent, free = false): string {
  const parts = [when(event)];
  if (event.location || event.organizer) {
    const venue = venueLine(event);
    // Listed by its address only: the name is the organizer's, who may not be the place
    const street = event.location?.match(/^\s*(\d[^\s,]*\s+[^\s,]+\s+[^,]+)/)?.[1].trim();
    parts.push(street && !venue.includes(street) ? `${venue} (${street})` : venue);
  }
  const price = free ? 'Free' : event.price;
  // Some sources put a paragraph of terms here, which the event's page has room for
  if (price && price.length <= 40 && !/^unknown$/i.test(price)) parts.push(price);
  return parts.join(' · ');
}

/** The dots stay at the end of a line when it wraps, never at the start of the next. */
const detailHtml = (details: string) => escapeHtml(details).replaceAll(' · ', '&nbsp;· ');

/** The first sentence or two about the event. Nothing when its listing says nothing about it. */
function blurb(event: EmailEvent, length = 200): string {
  if (!event.description?.trim()) return '';
  const text = (event.aiSummary || event.description).replace(/\s+/g, ' ').trim();
  if (text.length <= length) return text;
  return `${text.slice(0, length).replace(/\s+\S*$/, '')}…`;
}

function alsoOn(otherDates: { startDate: Date }[]): string {
  if (otherDates.length === 0) return '';
  const dates = otherDates
    .slice(0, 3)
    .map(({ startDate }) => formatDateEastern(startDate, { month: 'short', day: 'numeric' }));
  const more = otherDates.length - dates.length;
  return `Also ${dates.join(', ')}${more > 0 ? ` and ${more} more ${more === 1 ? 'date' : 'dates'}` : ''}`;
}

function imageOf(event: EmailEvent): string {
  const image = nextImageSrc(event.imageUrl) ?? DEFAULT_EVENT_IMAGE;
  return image.startsWith('/') ? `${env.NEXT_PUBLIC_APP_URL}${image}` : image;
}

const heading = (text: string) =>
  `<tr><td style="padding: 24px 24px 8px;"><h2 style="margin: 0; color: #111827; font-size: 18px; line-height: 1.35;">${escapeHtml(text)}</h2></td></tr>`;

const subheading = (text: string) =>
  `<tr><td style="padding: 12px 24px 2px;"><h3 style="margin: 0; color: #b45309; font-size: 15px; line-height: 1.35;">${escapeHtml(text)}</h3></td></tr>`;

const paragraphRow = (html: string) => `<tr><td style="padding: 0 24px;">${html}</td></tr>`;

const linkRow = (html: string) =>
  paragraphRow(`<p style="margin: 8px 0 0; color: #4b5563; font-size: 15px;">${html}</p>`);

const link = (label: string, url: string) =>
  `<a href="${escapeHtml(url)}" style="${LINK}">${escapeHtml(label)}</a>`;

/** The picture beside the title, date and place; what it's about under them, the card's full width. */
function eventCard(event: EmailEvent, details: string, extra: string[], about: string): string {
  const url = eventUrl(event);
  const small = 'margin: 4px 0 0; color: #4b5563; font-size: 14px; line-height: 1.45;';
  const under = [
    ...extra.map((line) => ({ line, style: `${small} color: #0f766e; font-weight: 600;` })),
    ...(about ? [{ line: about, style: small }] : []),
  ];
  const bottom = under.length > 0 ? 6 : 14;
  return `<tr><td style="padding: 6px 24px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #f9fafb; border-radius: 8px;"><tr>
<td width="80" valign="top" style="padding: 14px 0 ${bottom}px 14px;"><a href="${url}"><img src="${escapeHtml(imageOf(event))}" alt="" width="80" height="80" style="display: block; width: 80px; height: 80px; object-fit: cover; border-radius: 8px;" /></a></td>
<td valign="top" style="padding: 14px 14px ${bottom}px;">
<a href="${url}" style="color: #111827; font-size: 16px; font-weight: 600; line-height: 1.35; text-decoration: none;">${escapeHtml(event.title)}</a>
<p style="${small}">${detailHtml(details)}</p>
</td></tr>${under.length > 0 ? `<tr><td colspan="2" style="padding: 0 14px 14px;">${under.map(({ line, style }) => `<p style="${style}">${escapeHtml(line)}</p>`).join('')}</td></tr>` : ''}</table></td></tr>`;
}

const button = (label: string, url: string) =>
  `<a href="${escapeHtml(url)}" style="display: inline-block; background-color: #0871aa; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 16px; padding: 13px 28px; border-radius: 8px;">${escapeHtml(label)}</a>`;

/** The page around every email. `preview` is the line inboxes show after the subject. */
function layout(title: string, preview: string, rows: string, footer: string): string {
  const appUrl = env.NEXT_PUBLIC_APP_URL;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f3f4f6; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
<div style="display: none; max-height: 0; overflow: hidden;">${escapeHtml(preview)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #f3f4f6;"><tr><td align="center" style="padding: 24px 12px;">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width: 600px; width: 100%; background-color: #ffffff; border-radius: 12px; overflow: hidden;">
<tr><td style="background: #f59e0b; background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); padding: 18px 24px; text-align: center;"><a href="${appUrl}"><img src="${appUrl}/avlgo_logo.png" alt="AVL GO" width="110" style="max-width: 110px; height: auto; color: #ffffff; font-weight: 700;" /></a></td></tr>
${rows}
<tr><td style="padding: 24px; color: #6b7280; font-size: 13px; line-height: 1.6; text-align: center;">${footer}</td></tr>
</table></td></tr></table>
</body>
</html>`;
}

/**
 * Sent when an address is signed up, and nothing else is until its owner confirms. Anyone can type
 * in any address, so it says how many emails were asked for and never repeats what they typed; the
 * page behind the link shows that.
 */
export function confirmationEmail(options: {
  token: string;
  /** When this was asked for. The link turns on nothing newer */
  at: Date;
  /** How many the link can turn on. None when everything asked for is on already */
  waiting: number;
  /** They have as many alerts as we allow, so what they just asked for wasn't added */
  full: boolean;
}): Email {
  const { token, at, waiting, full } = options;
  const url = manageUrl(token);
  const fullNote = full
    ? 'You already have 20 alerts, the most one address can have, so not everything you just asked for was added. Remove one to make room.'
    : '';

  if (waiting === 0) {
    const text = fullNote || 'You already get this one, so there’s nothing more to do.';
    return {
      subject: full ? 'Your AVL GO alerts are full' : 'You’re already signed up',
      htmlBody: layout(
        'AVL GO emails',
        text,
        `<tr><td style="padding: 28px 24px 0;"><p style="${TEXT}">${escapeHtml(text)}</p>${button('See what I get', url)}</td></tr>`,
        'You got this because someone typed your address into avlgo.com.'
      ),
      textBody: `${text}\n\nSee what you get: ${url}\n`,
    };
  }

  const confirmUrl = `${url}&confirm=${at.getTime()}`;
  const asked =
    waiting === 1
      ? 'You asked AVL GO for an email alert. See what it is, then confirm to start it.'
      : `You asked AVL GO for ${waiting} email alerts. See what they are, then confirm to start them.`;
  const ignore = 'Didn’t ask for this? Ignore it. Nothing else will be sent unless you confirm.';
  return {
    subject: 'Confirm your AVL GO emails',
    htmlBody: layout(
      'Confirm your AVL GO emails',
      asked,
      `<tr><td style="padding: 28px 24px 0;">
<p style="${TEXT}">${asked}</p>
${fullNote ? `<p style="${TEXT}">${escapeHtml(fullNote)}</p>` : ''}
${button('See and confirm', confirmUrl)}
</td></tr>`,
      ignore
    ),
    textBody: `${asked}\n\n${confirmUrl}\n\n${fullNote ? `${fullNote}\n\n` : ''}${ignore}\n`,
  };
}

/** "Anything at The Grey Eagle" -> "New at The Grey Eagle"; "Trivia" -> "New: Trivia" */
function newLine(label: string): string {
  if (label.startsWith('Anything ')) return label.replace('Anything', 'New');
  if (/^(?:free )?events\b/i.test(label)) return `New ${label[0].toLowerCase()}${label.slice(1)}`;
  return `New: ${label}`;
}

function subjectFor({ thursday, sections, total, top30, wholeTop30 }: EmailContents): string {
  if (thursday.length > 0) {
    const [first, last] = [thursday[0], thursday[thursday.length - 1]].map(({ event }) => event);
    return `${thursdayTitle(thursday)} (${dateSpan(first.startDate, last.startDate)})`;
  }
  if (total === 1) return `New: ${shorten(sections[0].events[0].event.title)}`;
  if (total > 1) {
    return sections.length === 1
      ? `${shorten(newLine(sections[0].label))} (${total})`
      : `${total} new events for your alerts`;
  }
  if (wholeTop30) return `This week’s Top ${top30.length} in Asheville`;
  return top30.length === 1
    ? `New in the Top 30: ${shorten(top30[0].event.title)}`
    : `${top30.length} new events in the Top 30`;
}

/** What the email calls each ranking, over the picks from it. */
const LIST_TITLES: Record<PickList, string> = {
  overall: 'Top rated',
  weird: 'Top AVL weird',
  social: 'Top social',
};

/** The picks in order, by day. */
function byDay(picks: ThursdayPick[]): ThursdayPick[][] {
  const days = new Map<string, ThursdayPick[]>();
  for (const pick of picks) {
    const day = getDateStringEastern(pick.event.startDate);
    days.set(day, [...(days.get(day) ?? []), pick]);
  }
  return [...days.values()];
}

/** It only says six when each of the three days has them. */
function thursdayTitle(picks: ThursdayPick[]): string {
  const days = byDay(picks);
  const full = days.length === 3 && days.every((day) => day.length === PICKS_PER_DAY);
  return full
    ? `${PICKS_PER_DAY} things to do on Fri, Sat, and Sun`
    : 'Things to do on Fri, Sat, and Sun';
}

/** "Dec 25-27", or "Jan 30-Feb 1" */
function dateSpan(first: Date, last: Date): string {
  const [from, to] = [first, last].map((date) =>
    formatDateEastern(date, { month: 'short', day: 'numeric' })
  );
  if (from === to) return from;
  const [month, day] = to.split(' ');
  return `${from}-${from.startsWith(month) ? day : to}`;
}

/** Text from a listing made fit for a subject: one line, not too long. */
function shorten(text: string): string {
  const line = text.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}

/** Everything one person gets that day, in one message. */
export function digestEmail(contents: EmailContents, token: string): Email {
  const { thursday, sections, top30, wholeTop30 } = contents;
  const appUrl = env.NEXT_PUBLIC_APP_URL;
  const rows: string[] = [];
  const text: string[] = [];

  if (thursday.length > 0) {
    const title = thursdayTitle(thursday);
    rows.push(
      `<tr><td style="padding: 24px 24px 0;"><h1 style="margin: 0; color: #111827; font-size: 20px; line-height: 1.3;">${title}</h1></td></tr>`
    );
    text.push(title.toUpperCase());
    for (const day of byDay(thursday)) {
      const date = formatEasternDate(day[0].event.startDate);
      rows.push(heading(date));
      text.push(date.toUpperCase());
      for (const [i, { event, list, free, goodAlone }] of day.entries()) {
        if (list !== day[i - 1]?.list) {
          rows.push(subheading(LIST_TITLES[list]));
          text.push(`${LIST_TITLES[list]}:`);
        }
        const details = detailLine(event, free);
        const extra = goodAlone ? ['A good one to go to on your own'] : [];
        const about = blurb(event);
        rows.push(eventCard(event, details, extra, about));
        text.push(
          [event.title, details, ...extra, about, eventUrl(event)].filter(Boolean).join('\n')
        );
      }
    }
    const newsletter = 'Nathan’s Newsletter';
    const newsletterUrl = 'https://nathansnewsletter.com/';
    const more = 'has a longer, hand-picked weekend guide';
    rows.push(linkRow(`Want more? ${link(newsletter, newsletterUrl)} ${more}.`));
    text.push(`Want more? ${newsletter} ${more}: ${newsletterUrl}`);
  }

  for (const { label, events, more, path } of sections) {
    rows.push(heading(newLine(label)));
    text.push(newLine(label).toUpperCase());
    for (const { event, otherDates } of events) {
      const details = detailLine(event);
      const dates = alsoOn(otherDates);
      const about = blurb(event);
      rows.push(eventCard(event, details, dates ? [dates] : [], about));
      text.push([event.title, details, dates, about, eventUrl(event)].filter(Boolean).join('\n'));
    }
    if (more > 0) {
      const url = `${appUrl}${path}`;
      const rest =
        events.length > 0
          ? `And ${more} more`
          : `See ${more} new ${more === 1 ? 'event' : 'events'}`;
      rows.push(linkRow(link(rest, url)));
      text.push(`${rest}: ${url}`);
    }
  }

  if (top30.length > 0) {
    const title = wholeTop30 ? `This week’s Top ${top30.length}` : 'New in the Top 30';
    const place = (rank: number) => (wholeTop30 ? `${rank}.` : `#${rank}`);
    rows.push(heading(title));
    text.push(title.toUpperCase());
    rows.push(
      paragraphRow(
        `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${top30
          .map(
            ({ event, rank }) =>
              `<tr><td valign="top" width="38" style="padding: 7px 0; color: #6b7280; font-size: 15px;">${place(rank)}</td><td style="padding: 7px 0; color: #4b5563; font-size: 14px; line-height: 1.4;"><a href="${eventUrl(event)}" style="color: #111827; font-size: 15px; font-weight: 600; text-decoration: none;">${escapeHtml(event.title)}</a><br />${detailHtml(detailLine(event))}</td></tr>`
          )
          .join('')}</table>`
      )
    );
    text.push(
      top30
        .map(
          ({ event, rank }) =>
            `${place(rank)} ${event.title}\n${detailLine(event)}\n${eventUrl(event)}`
        )
        .join('\n\n')
    );
    if (!wholeTop30) {
      const url = `${appUrl}/events/top30`;
      rows.push(linkRow(link('See the whole Top 30', url)));
      text.push(`See the whole Top 30: ${url}`);
    }
  }

  const subject = subjectFor(contents);
  const url = manageUrl(token);
  const stopUrl = `${url}&stop=1`;
  // Never empty: without it none of this is offered or sent (emailOffer)
  const address = `AVL GO, ${env.EMAIL_POSTAL_ADDRESS}`;
  const footer = `You asked for these at avlgo.com.<br />${link('Change what I get', url)} &nbsp;·&nbsp; ${link('Unsubscribe', stopUrl)}<br />${escapeHtml(address)}`;
  const titles = [...thursday, ...sections.flatMap((section) => section.events), ...top30]
    .slice(0, 3)
    .map(({ event }) => event.title);
  text.push(
    `You asked for these at avlgo.com.\nChange what you get: ${url}\nUnsubscribe: ${stopUrl}\n${address}`
  );
  return {
    subject,
    htmlBody: layout(subject, titles.join(', '), rows.join('\n'), footer),
    textBody: `${text.join('\n\n')}\n`,
  };
}

/** The Thursday picks on their own, for the admins. */
export const thursdayEmail = (thursday: ThursdayPick[], token: string): Email =>
  digestEmail({ thursday, sections: [], total: 0, top30: [], wholeTop30: false }, token);
