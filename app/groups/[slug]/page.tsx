import { cache } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { CalendarClock, CalendarDays, ChevronRight, ExternalLink, MapPin } from 'lucide-react';
import IntentLink from '@/components/IntentLink';
import Header from '@/components/Header';
import FooterCredit from '@/components/FooterCredit';
import { DiscoverBar, DiscoverCard } from '@/components/DiscoverEvents';
import GroupCard from '@/components/groups/GroupCard';
import GroupEventRow from '@/components/groups/GroupEventRow';
import NextEventCard, { CardPicture } from '@/components/groups/NextEventCard';
import {
  getGroupDirectory,
  getGroupPage,
  type GroupDirectoryEntry,
  type GroupEventRowData,
  type GroupPageData,
} from '@/lib/db/queries/groups';
import { pickDiscoverEvents } from '@/lib/events/discoverPicks';
import { getRankedTop30 } from '@/lib/events/top30';
import { GROUP_CATEGORIES, groupCategoryLabel, isGroupCategory } from '@/lib/groups/categories';
import { GROUP_UPCOMING_VISIBLE, splitStarted } from '@/lib/groups/pageEvents';
import { relatedGroups } from '@/lib/groups/relatedGroups';
import { buildGroupJsonLd, buildGroupMetaDescription, buildGroupTitle } from '@/lib/seo/groupSeo';
import { SITE_OPEN_GRAPH, SITE_URL } from '@/lib/seo/site';

interface PageProps {
  params: Promise<{ slug: string }>;
}

// generateMetadata and the page both need the group; this makes it one load per request.
const loadGroup = cache((slug: string) => getGroupPage(slug));

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const group = await loadGroup(slug);

  if (!group) {
    return {
      title: 'Group not found',
      description: "The group you're looking for could not be found.",
      robots: { index: false, follow: true },
    };
  }

  const url = `${SITE_URL}/groups/${group.slug}`;
  const title = buildGroupTitle(group);
  const description = buildGroupMetaDescription(group);
  const image = group.image
    ? { url: new URL(group.image, SITE_URL).href, alt: group.name }
    : SITE_OPEN_GRAPH.images[0];

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { ...SITE_OPEN_GRAPH, url, title, description, images: [image] },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image.url],
      creator: '@mattbrooksxyz',
    },
  };
}

const textLinkClasses =
  'font-medium text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 hover:underline underline-offset-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';

const sectionHeadingClasses = 'text-lg sm:text-xl font-bold text-gray-900 dark:text-gray-100';

const eventListClasses =
  'overflow-hidden bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl divide-y divide-gray-200 dark:divide-gray-800';

const summaryClasses =
  'inline-flex items-center gap-2 cursor-pointer select-none rounded hover:text-brand-600 dark:hover:text-brand-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 [&::-webkit-details-marker]:hidden list-none';

/** The directory's ?cat= value; unknown categories collect under "other" there. */
const categoryParam = (category: string) => (isGroupCategory(category) ? category : 'other');

/** A few groups have only a page on a social site. */
function websiteLabel(url: string): string {
  const site = /^https?:\/\/(?:[\w-]+\.)*(facebook|instagram)\.com(?:\/|$)/i.exec(url)?.[1];
  if (!site) return 'Visit their website';
  return `See them on ${site.toLowerCase() === 'facebook' ? 'Facebook' : 'Instagram'}`;
}

/** The page does without these when they fail; the group itself is what people came for. */
async function orEmpty<T>(what: string, load: Promise<T[]>): Promise<T[]> {
  try {
    return await load;
  } catch (error) {
    console.error(`[GroupPage] Could not load ${what}:`, error);
    return [];
  }
}

export default async function GroupPage({ params }: PageProps) {
  // Per request, like /groups: the matched events are cached per Eastern date, so the page itself
  // must not outlive that cache (yesterday's events would read as upcoming after midnight).
  await connection();
  const { slug } = await params;
  const group = await loadGroup(slug);

  if (!group) notFound();

  const [directory, top30] = await Promise.all([
    orEmpty('the directory', getGroupDirectory()),
    orEmpty('the Top 30', getRankedTop30()),
  ]);

  const related = relatedGroups(group.slug, directory);

  const { upcoming, started } = splitStarted(group.upcoming);
  const visible = upcoming.slice(0, GROUP_UPCOMING_VISIBLE);
  const [next, ...shown] = visible as [GroupEventRowData?, ...GroupEventRowData[]];
  const rest = upcoming.slice(GROUP_UPCOMING_VISIBLE);
  // A weekly event says the same thing every week, so only its first date has the summary
  const isFirstOfItsTitle = (event: GroupEventRowData) =>
    visible.find(({ title }) => title.toLowerCase() === event.title.toLowerCase()) === event;

  // The top of the Top 30, less the event this page already leads with
  const picks = pickDiscoverEvents({ eventId: next?.id ?? '', similar: [], top30 });

  const jsonLd = buildGroupJsonLd(
    { ...group, upcoming },
    next ? next.imageUrl : group.image,
    SITE_URL
  );

  return (
    <main className="min-h-screen flex flex-col bg-gray-50 dark:bg-gray-950">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />
      <Header activeTab="groups" />

      <div className="flex-grow">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-3 sm:pt-5 pb-10">
          <div className="lg:flex lg:items-center lg:justify-between">
            <DiscoverBar className="lg:order-last" />
            <Breadcrumbs group={group} />
          </div>

          <div className="mt-4 lg:mt-6 grid gap-6 lg:gap-10 lg:grid-cols-[minmax(0,1fr)_26rem] lg:items-start">
            <GroupIntro group={group} next={next} />
            {next ? (
              <NextEventCard event={next} />
            ) : (
              <NothingScheduled
                group={group}
                startedToday={started.at(-1)}
                hasRelated={related.length > 0}
              />
            )}
          </div>

          {shown.length > 0 && (
            <section aria-labelledby="upcoming-heading" className="mt-10">
              <h2 id="upcoming-heading" className={sectionHeadingClasses}>
                More upcoming events{' '}
                <span className="font-normal text-gray-500 dark:text-gray-400">
                  ({upcoming.length - 1})
                </span>
              </h2>
              <ul className={`mt-3 ${eventListClasses}`}>
                {shown.map((event) => (
                  <GroupEventRow
                    key={event.id}
                    event={event}
                    showSummary={isFirstOfItsTitle(event)}
                  />
                ))}
              </ul>
              {/* A daily group can list dozens; the rest fold away natively, no client JS. */}
              {rest.length > 0 && (
                <details className="group/more mt-3">
                  <summary
                    className={`${summaryClasses} text-sm font-medium text-gray-700 dark:text-gray-300`}
                  >
                    <Chevron className="group-open/more:rotate-90" />
                    <span className="group-open/more:hidden">Show {rest.length} more</span>
                    <span className="hidden group-open/more:inline">Show fewer</span>
                  </summary>
                  <ul className={`mt-3 ${eventListClasses}`}>
                    {rest.map((event) => (
                      <GroupEventRow key={event.id} event={event} />
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}

          {directory.length > 0 && (
            <RelatedGroups group={group} related={related} directory={directory} />
          )}

          <DiscoverCard title="What’s on around Asheville" picks={picks} className="mt-10" />

          {started.length > 0 && (
            <section aria-labelledby="started-heading" className="mt-10">
              <h2 id="started-heading" className={sectionHeadingClasses}>
                Earlier today
              </h2>
              <ul className={`mt-3 ${eventListClasses}`}>
                {started.map((event) => (
                  <GroupEventRow key={event.id} event={event} past />
                ))}
              </ul>
            </section>
          )}

          <PastEvents group={group} open={upcoming.length === 0} />
        </div>
      </div>

      <footer className="bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 mt-8 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
        <FooterCredit />
        <p>© {new Date().getFullYear()} AVL GO.</p>
      </footer>
    </main>
  );
}

function Chevron({ className }: { className: string }) {
  return (
    <ChevronRight
      size={16}
      aria-hidden="true"
      className={`shrink-0 text-gray-400 dark:text-gray-500 transition-transform ${className}`}
    />
  );
}

/** The same trail the JSON-LD gives search engines, plus the category on the way */
function Breadcrumbs({ group }: { group: GroupPageData }) {
  return (
    <nav aria-label="Breadcrumb" className="text-sm text-gray-600 dark:text-gray-400">
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <li>
          <IntentLink
            href="/groups"
            className={textLinkClasses}
            data-ph-capture-attribute-discover="group_directory"
          >
            Asheville groups
          </IntentLink>
        </li>
        <li aria-hidden="true">
          <ChevronRight size={14} className="text-gray-400 dark:text-gray-500" />
        </li>
        <li>
          <IntentLink
            href={`/groups?cat=${categoryParam(group.category)}`}
            className={textLinkClasses}
            data-ph-capture-attribute-discover="group_category"
          >
            {groupCategoryLabel(group.category)}
          </IntentLink>
        </li>
      </ol>
    </nav>
  );
}

/** What the group is, when and where it meets, and how to reach it */
function GroupIntro({ group, next }: { group: GroupPageData; next?: GroupEventRowData }) {
  const facts = [
    { label: 'When', value: group.schedule, Icon: CalendarDays },
    // The card has it too, but on a phone that's below the first screen
    {
      label: 'Next event',
      value: next && `Next: ${next.fullWhenLabel}`,
      Icon: CalendarClock,
      className: 'lg:hidden font-semibold',
    },
    { label: 'Where', value: group.homeBase, Icon: MapPin },
  ].filter((fact) => fact.value);
  const links = [
    { label: 'Join on Meetup', url: group.meetupUrl },
    { label: group.website && websiteLabel(group.website), url: group.website },
  ].filter((link) => link.url);

  return (
    <div>
      <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-gray-900 dark:text-gray-100 break-words">
        {group.name}
      </h1>
      {group.description && (
        <p className="mt-3 text-base sm:text-lg text-gray-700 dark:text-gray-300">
          {group.description}
        </p>
      )}

      {facts.length > 0 && (
        <dl className="mt-5 space-y-2.5">
          {facts.map(({ label, value, Icon, className = '' }) => (
            <div key={label} className={`flex items-start gap-3 ${className}`}>
              <Icon
                size={18}
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-400"
              />
              <dt className="sr-only">{label}</dt>
              <dd className="text-gray-900 dark:text-gray-100">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {links.length > 0 && (
        <div className="mt-6 flex flex-wrap gap-2">
          {links.map(({ label, url }, i) => (
            <a
              key={label}
              href={url!}
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-50 dark:focus-visible:ring-offset-gray-950 ${
                i === 0
                  ? 'border-brand-600 bg-brand-600 text-white hover:border-brand-700 hover:bg-brand-700'
                  : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200 hover:border-brand-400 hover:text-brand-600 dark:hover:border-brand-500 dark:hover:text-brand-400'
              }`}
            >
              {label}
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          ))}
        </div>
      )}

      <p className="mt-4 text-sm text-gray-500 dark:text-gray-400">
        {links.length > 0
          ? 'AVL GO lists this group but doesn’t run it, so check with them before your first visit.'
          : 'AVL GO lists this group but doesn’t run it, and we don’t have a website for them.'}
      </p>
    </div>
  );
}

/** Stands in for the next event, and sends people on to groups that are meeting */
function NothingScheduled({
  group,
  startedToday,
  hasRelated,
}: {
  group: GroupPageData;
  startedToday?: GroupEventRowData;
  hasRelated: boolean;
}) {
  const last = startedToday ?? group.past.at(0);
  const lastLabel = startedToday ? 'earlier today' : group.lastEventLabel;
  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
      <CardPicture src={group.image} />
      <div className="p-4 sm:p-5">
        <h2 className="font-bold text-gray-900 dark:text-gray-100">
          {group.quietSince && !startedToday
            ? `No events listed since ${group.quietSince}`
            : 'No upcoming events listed right now'}
        </h2>
        <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
          {last && (
            <>
              The last one we have was {lastLabel} (
              <IntentLink
                href={last.href}
                className={textLinkClasses}
                data-ph-capture-attribute-discover="group_last_event"
              >
                see the details
              </IntentLink>
              ).{' '}
            </>
          )}
          {group.meetupUrl || group.website
            ? `Their ${group.meetupUrl ? 'Meetup page' : 'website'} may have newer dates.`
            : 'New dates show up here when we find them.'}
        </p>
        {hasRelated && (
          <a href="#similar-groups" className={`mt-3 inline-block text-sm ${textLinkClasses}`}>
            See similar groups
          </a>
        )}
      </div>
    </div>
  );
}

/**
 * Up to six groups like this one, then every other way in: the rest of its category by name (which
 * also puts each group page a link or two from every other), and the other categories.
 */
function RelatedGroups({
  group,
  related,
  directory,
}: {
  group: GroupPageData;
  related: GroupDirectoryEntry[];
  directory: GroupDirectoryEntry[];
}) {
  const sameCategory = directory.filter(({ category }) => category === group.category);
  const otherCategories = GROUP_CATEGORIES.filter(({ value }) => value !== group.category)
    .map(({ value, label }) => ({
      value,
      label,
      count: directory.filter(({ category }) => category === value).length,
    }))
    .filter(({ count }) => count > 0);
  const label = groupCategoryLabel(group.category);

  return (
    <section id="similar-groups" aria-labelledby="related-heading" className="mt-10 scroll-mt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="related-heading" className={sectionHeadingClasses}>
          {related.length > 0 ? 'Similar groups around Asheville' : 'More groups around Asheville'}
        </h2>
        <IntentLink
          href="/groups"
          className={`text-sm ${textLinkClasses}`}
          data-ph-capture-attribute-discover="group_directory"
        >
          Browse all {directory.length} groups
        </IntentLink>
      </div>
      {related.length > 0 && (
        <ul className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-sm:[&>li:nth-child(n+5)]:hidden">
          {related.map((entry) => (
            <li key={entry.slug}>
              <GroupCard group={entry} discover="group_similar" />
            </li>
          ))}
        </ul>
      )}

      <details className="group/category mt-4" open={related.length < 3}>
        <summary
          className={`${summaryClasses} text-sm font-medium text-gray-700 dark:text-gray-300`}
        >
          <Chevron className="group-open/category:rotate-90" />
          All {sameCategory.length} {label} groups
        </summary>
        <ul className="mt-3 columns-1 sm:columns-2 lg:columns-3 gap-x-6 text-sm">
          {sameCategory.map(({ slug, name }) => (
            <li key={slug} className="break-inside-avoid py-1">
              {slug === group.slug ? (
                <span aria-current="page" className="text-gray-500 dark:text-gray-400">
                  {name}
                </span>
              ) : (
                <IntentLink
                  href={`/groups/${slug}`}
                  className={textLinkClasses}
                  data-ph-capture-attribute-discover="group_same_category"
                >
                  {name}
                </IntentLink>
              )}
            </li>
          ))}
        </ul>
      </details>

      <h3 className="mt-6 text-sm font-semibold text-gray-900 dark:text-gray-100">
        Other kinds of groups
      </h3>
      {/* One row that scrolls sideways on phones, like the directory's */}
      <ul className="mt-2 -mx-4 px-4 py-1 sm:mx-0 sm:px-0 flex flex-nowrap sm:flex-wrap gap-2 overflow-x-auto sm:overflow-visible [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {otherCategories.map(({ value, label, count }) => (
          <li key={value} className="shrink-0">
            <IntentLink
              href={`/groups?cat=${value}`}
              data-ph-capture-attribute-discover="group_category"
              className="inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-full text-sm font-medium border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 hover:border-brand-400 dark:hover:border-brand-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              {label}
              <span className="text-gray-500 dark:text-gray-400">{count}</span>
            </IntentLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PastEvents({ group, open }: { group: GroupPageData; open: boolean }) {
  if (group.pastTotal === 0) return null;
  const hiddenCount = group.pastTotal - group.past.length;

  return (
    <section aria-label="Past events" className="mt-10">
      {/* Collapsed, unless past events are all this group has to show. */}
      <details className="group/past" open={open}>
        <summary className={`${summaryClasses} ${sectionHeadingClasses}`}>
          <Chevron className="group-open/past:rotate-90" />
          Past events{' '}
          <span className="font-normal text-gray-500 dark:text-gray-400">({group.pastTotal})</span>
        </summary>
        <ul className={`mt-3 ${eventListClasses}`}>
          {group.past.map((event) => (
            <GroupEventRow key={event.id} event={event} past />
          ))}
        </ul>
        {hiddenCount > 0 && (
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">and {hiddenCount} more</p>
        )}
      </details>
    </section>
  );
}
