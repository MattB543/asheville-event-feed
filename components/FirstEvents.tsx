import { EventFeedSkeleton } from './EventCardSkeleton';
import { CARD_BOX, CARD_BOX_UNDER_HEADING } from './EventCard';
import { cleanAshevilleFromSummary, cleanMarkdown } from '@/lib/utils/parsers';
import { generateEventSlug } from '@/lib/utils/slugify';
import { formatDateEastern, getDateStringEastern } from '@/lib/utils/timezone';
import { venueLine } from '@/lib/utils/venueName';

export interface FirstEvent {
  id: string;
  title: string;
  startDate: Date | string;
  timeUnknown?: boolean | null;
  location?: string | null;
  organizer?: string | null;
  aiSummary?: string | null;
  description?: string | null;
  score?: number | null;
}

// On the list, not on each of its rows, to keep the page small
const LIST = 'divide-y divide-gray-300 dark:divide-gray-600 text-gray-600 dark:text-gray-400';

/**
 * What /events and /events/top30 show until the app starts: a plain list of the feed's first
 * events (the top events of three days, or the Top 30), so the page's HTML has real links for search engines and AI assistants. Everyone gets
 * the same list, so a visitor with filters sees the skeleton instead (lib/events/feedFiltered.ts).
 *
 * Every box has the height of the one EventFeed and EventCard draw in its place, so the feed
 * takes over without moving the page. A change of spacing there belongs here too.
 */
export default function FirstEvents({
  events,
  ranked,
  isCompact,
  filtered,
}: {
  events: FirstEvent[];
  /** Top 30: numbered, in the order given. Otherwise by day. */
  ranked: boolean;
  /** Whether the feed shows an event as a single line on wide screens */
  isCompact: (event: FirstEvent) => boolean;
  /** Whether this visitor has filters. Only the browser knows. */
  filtered: boolean;
}) {
  if (events.length === 0) return <EventFeedSkeleton />;

  const dayOf = (event: FirstEvent) => getDateStringEastern(new Date(event.startDate));
  const days = [...new Set(events.map(dayOf))];

  return (
    <div data-feed-filtered={filtered ? '' : undefined} suppressHydrationWarning>
      <div className="feed-skeleton">
        <EventFeedSkeleton />
      </div>
      <div className="first-events max-w-7xl mx-auto px-0 sm:px-6 lg:px-8 py-6">
        <Placeholder className="mb-6 h-9 sm:h-10" />
        {ranked ? (
          <>
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 lg:gap-4 mb-4">
              <h1 className="px-3 sm:px-0 text-lg sm:text-2xl font-bold text-gray-900 dark:text-gray-100">
                Top 30 events in the next 30 days
              </h1>
              <Placeholder className="h-[38px] w-64" />
            </div>
            {/* The lists' names wrap on the narrowest phones */}
            <Placeholder className="mb-4 h-24 max-[380px]:h-29 sm:h-10" />
            <ul className={`${CARD_BOX} ${LIST}`}>
              {events.map((event, i) => (
                <Row key={event.id} event={event} rank={i + 1} compact={isCompact(event)} />
              ))}
            </ul>
          </>
        ) : (
          <div className="flex flex-col gap-10 mt-3">
            {days.map((day) => {
              const dayEvents = events.filter((event) => dayOf(event) === day);
              return (
                <div key={day}>
                  <h2 className="text-xl font-bold text-gray-800 dark:text-gray-100 bg-white dark:bg-gray-900 sm:border sm:border-b-0 sm:border-gray-200 dark:sm:border-gray-700 sm:rounded-t-lg pt-3 pb-2 px-3 sm:px-4">
                    {formatDateEastern(new Date(dayEvents[0].startDate), {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </h2>
                  <ul className={`${CARD_BOX_UNDER_HEADING} ${LIST}`}>
                    {dayEvents.map((event) => (
                      <Row key={event.id} event={event} compact={isCompact(event)} />
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** Stands where the search bar and buttons will be, which do nothing until the app starts */
function Placeholder({ className }: { className: string }) {
  return (
    <div
      className={`mx-3 sm:mx-0 rounded-lg bg-gray-200 dark:bg-gray-800 animate-pulse ${className}`}
    />
  );
}

function Row({ event, rank, compact }: { event: FirstEvent; rank?: number; compact: boolean }) {
  const startDate = new Date(event.startDate);
  const { text, more } = cardText(event);
  const details = [
    formatDateEastern(startDate, { weekday: 'short', month: 'short', day: 'numeric' }),
    !event.timeUnknown && formatDateEastern(startDate, { hour: 'numeric', minute: '2-digit' }),
    // venueLine calls an event with neither "Online"
    (event.location || event.organizer) && venueLine(event),
  ];
  return (
    <li
      className={`px-3 pt-4 ${
        // Room for the card's badges, one line lower when it names a host
        event.organizer ? 'pb-[50px]' : 'pb-7'
      } ${
        compact
          ? 'sm:flex sm:items-center sm:h-[45px] sm:px-5 sm:py-0'
          : 'sm:grid sm:grid-cols-[192px_1fr] sm:gap-4 sm:px-5 sm:py-6 xl:grid-cols-[192px_384px_1fr]'
      }`}
    >
      <div
        className={`h-[130px] bg-gray-200 dark:bg-gray-700 rounded-lg ${compact ? 'sm:hidden' : 'sm:h-32 sm:rounded'}`}
      />
      <div
        className={`pt-3 sm:pt-0 min-w-0 ${compact ? 'sm:flex sm:items-baseline sm:gap-2' : ''}`}
      >
        <h3
          className={`pr-13 sm:pr-0 text-base font-bold leading-tight text-brand-600 dark:text-brand-400 ${
            compact ? 'sm:text-sm sm:font-medium sm:truncate' : ''
          }`}
        >
          <a href={`/events/${generateEventSlug(event.title, startDate, event.id)}`}>
            {rank ? `${rank}. ` : ''}
            {event.title}
          </a>
        </h3>
        <p className={`mt-1.5 text-xs truncate ${compact ? 'sm:mt-0 sm:shrink-0' : ''}`}>
          {details.filter(Boolean).join(' · ')}
        </p>
      </div>
      {(event.aiSummary || !compact) && (
        <p
          data-more={more}
          className={`mt-2 sm:mt-0 text-sm leading-relaxed ${
            event.aiSummary ? 'line-clamp-2' : 'max-sm:hidden'
          } ${
            compact
              ? 'sm:hidden'
              : // Below it, the card's row of buttons
                'sm:line-clamp-none sm:pb-[54px] sm:col-span-2 xl:col-span-1 xl:pb-[46px]'
          }`}
        >
          {text}
        </p>
      )}
    </li>
  );
}

/**
 * The card's text, and the link it ends with on wide screens (globals.css keeps room for that).
 * Without a summary the card shows the description, on wide screens only.
 */
function cardText({ aiSummary, description }: FirstEvent): { text: string; more?: string } {
  if (aiSummary) {
    return { text: cleanAshevilleFromSummary(cleanMarkdown(aiSummary)), more: 'View original' };
  }
  const text = cleanMarkdown(description) || 'No description available.';
  return text.length > 295
    ? { text: `${text.slice(0, 295).trimEnd()}...`, more: 'View more' }
    : { text };
}
