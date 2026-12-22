import { ArrowRight, CalendarDays, MapPin, Ticket } from 'lucide-react';
import IntentLink from '@/components/IntentLink';
import WholeImage from '@/components/WholeImage';
import type { GroupEventRowData } from '@/lib/db/queries/groups';

/** The picture across the top of the card beside the group's name */
export function CardPicture({ src }: { src: string | null }) {
  if (!src) return null;
  return (
    <div className="relative aspect-video overflow-hidden bg-gray-200 dark:bg-gray-800">
      <WholeImage
        src={src}
        alt=""
        sizes="(min-width: 1024px) 420px, 100vw"
        priority
        referrerPolicy="no-referrer"
      />
    </div>
  );
}

/** The next chance to go, beside the group's name: picture, when, where, price and what it is. */
export default function NextEventCard({ event }: { event: GroupEventRowData }) {
  return (
    <IntentLink
      href={event.href}
      data-ph-capture-attribute-discover="group_next_event"
      className="group block overflow-hidden rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 hover:border-brand-400 dark:hover:border-brand-500 hover:shadow-md hover:shadow-brand-600/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
    >
      <CardPicture src={event.imageUrl} />
      <div className="p-4 sm:p-5">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-300">
          Next event
        </h2>
        <p className="mt-1 text-lg font-bold leading-snug text-gray-900 dark:text-gray-100 group-hover:text-brand-600 dark:group-hover:text-brand-400 break-words">
          {event.title}
        </p>
        <ul className="mt-2 space-y-1 text-sm text-gray-700 dark:text-gray-300">
          <li className="flex items-start gap-2">
            <CalendarDays size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
            {event.fullWhenLabel}
          </li>
          {event.venue && (
            <li className="flex items-start gap-2">
              <MapPin size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              {event.venue}
            </li>
          )}
          {event.price && (
            <li className="flex items-start gap-2">
              <Ticket size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              {event.price}
            </li>
          )}
        </ul>
        {event.summary && (
          <p className="mt-3 text-sm text-gray-600 dark:text-gray-400 line-clamp-3">
            {event.summary}
          </p>
        )}
        <p className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-brand-600 dark:text-brand-400 group-hover:underline underline-offset-2">
          See the details
          <ArrowRight size={16} aria-hidden="true" />
        </p>
      </div>
    </IntentLink>
  );
}
