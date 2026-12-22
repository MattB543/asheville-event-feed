/**
 * The search title, meta description and JSON-LD for /groups/[slug].
 *
 * As with event pages, every claim comes from a stored field: a group whose home base names no
 * single town gets no `areaServed`.
 */

import type { GroupPageData } from '@/lib/db/queries/groups';
import { GROUP_UPCOMING_VISIBLE } from '@/lib/groups/pageEvents';
import { truncateAtWord } from '@/lib/seo/eventJsonLd';
import { extractCity, KNOWN_CITIES } from '@/lib/utils/geo';

type GroupSeoInput = Pick<
  GroupPageData,
  'slug' | 'name' | 'description' | 'schedule' | 'homeBase' | 'meetupUrl'
> & { upcoming: Pick<GroupPageData['upcoming'][number], 'href' | 'title'>[] };

const META_DESCRIPTION_MAX = 160;
/** Google shows about 60 characters, and the root layout adds " | AVL GO" */
const TITLE_MAX = 60 - ' | AVL GO'.length;

/** Names the town itself, not a street called after it ("Hendersonville Rd") */
const mentions = (text: string, town: string) =>
  new RegExp(`\\b${town}s?\\b(?! (rd|road|st|street|ave|hwy|highway)\\b)`, 'i').test(text);

/**
 * The one town a home base names ("Pisgah Brewing, Black Mountain"), or null for none, several or a
 * whole region ("Asheville area").
 */
export function groupTown(homeBase: string | null): string | null {
  if (!homeBase || /\barea\b/i.test(homeBase)) return null;
  const towns = KNOWN_CITIES.filter((city) => mentions(homeBase, city));
  if (towns.length > 0) return towns.length === 1 ? towns[0] : null;
  // Knows some venues by name alone
  return extractCity(homeBase) === 'Asheville' ? 'Asheville' : null;
}

/**
 * "AVL Writers in Asheville, NC: Events & Info". The place is what people search with, so a name
 * that lacks it gets it, and "Events & Info" gives way when there isn't room for both.
 */
export function buildGroupTitle(group: Pick<GroupSeoInput, 'name' | 'homeBase'>): string {
  const town = groupTown(group.homeBase);
  const hasPlace =
    mentions(group.name, 'Asheville') ||
    // "Western North Carolina Disc Golf Association near Asheville, NC" says it twice
    (town ? mentions(group.name, town) : /\bNC\b|North Carolina/i.test(group.name));
  const title = hasPlace
    ? group.name
    : `${group.name} ${town ? `in ${town}` : 'near Asheville'}, NC`;
  const full = `${title}: Events & Info`;
  return full.length <= TITLE_MAX ? full : title;
}

/** The group's own description, then what else fits of the place, the schedule and what's here. */
export function buildGroupMetaDescription(
  group: Pick<GroupSeoInput, 'name' | 'description' | 'schedule' | 'homeBase'>
): string {
  const town = groupTown(group.homeBase);
  const about = group.description?.trim() || `${group.name}, a local group.`;
  const extras = [
    // "Asheville Guitar League" meets in Fairview, so only naming that town will do
    mentions(about, town ?? 'Asheville') ? null : `${town ?? 'Near Asheville'}, NC.`,
    group.schedule && `When: ${group.schedule.replace(/\.$/, '')}.`,
    'Events and similar groups on AVL GO.',
  ];
  let text = truncateAtWord(about, META_DESCRIPTION_MAX);
  for (const extra of extras) {
    if (extra && text.length + 1 + extra.length <= META_DESCRIPTION_MAX) text += ` ${extra}`;
  }
  return text;
}

/** JSON-LD breadcrumbs, from the home page down to the page they're on. */
export function buildBreadcrumbs(siteUrl: string, trail: { name: string; path: string }[]) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: [{ name: 'AVL GO', path: '' }, ...trail].map(({ name, path }, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name,
      item: `${siteUrl}${path}`,
    })),
  };
}

/**
 * The page, the organization it's about and its upcoming events. The events are only links: Google
 * wants Event markup on an event's own page, not on a page that lists several, and each has it there.
 * `image` is the picture the page shows.
 */
export function buildGroupJsonLd(group: GroupSeoInput, image: string | null, siteUrl: string) {
  const path = `/groups/${group.slug}`;
  const url = `${siteUrl}${path}`;
  const town = groupTown(group.homeBase);
  const events = group.upcoming.slice(0, GROUP_UPCOMING_VISIBLE);

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': url,
        url,
        name: buildGroupTitle(group),
        description: buildGroupMetaDescription(group),
        inLanguage: 'en-US',
        isPartOf: { '@id': `${siteUrl}/#website` },
        about: { '@id': `${url}#group` },
        primaryImageOfPage: image
          ? { '@type': 'ImageObject', url: new URL(image, siteUrl).href }
          : undefined,
        breadcrumb: buildBreadcrumbs(siteUrl, [
          { name: 'Groups', path: '/groups' },
          { name: group.name, path },
        ]),
        mainEntity:
          events.length > 0
            ? {
                '@type': 'ItemList',
                name: `Upcoming events from ${group.name}`,
                numberOfItems: group.upcoming.length,
                itemListElement: events.map((event, i) => ({
                  '@type': 'ListItem',
                  position: i + 1,
                  name: event.title,
                  url: `${siteUrl}${event.href}`,
                })),
              }
            : undefined,
      },
      {
        '@type': 'Organization',
        '@id': `${url}#group`,
        name: group.name,
        description: group.description ?? undefined,
        // Not the website: it can belong to a library or center that hosts several groups
        sameAs: group.meetupUrl ? [group.meetupUrl] : undefined,
        areaServed: town
          ? {
              '@type': 'City',
              name: town,
              containedInPlace: { '@type': 'State', name: 'North Carolina' },
            }
          : undefined,
      },
    ],
  };
}
