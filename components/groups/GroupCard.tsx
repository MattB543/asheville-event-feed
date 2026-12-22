import { MapPin } from 'lucide-react';
import IntentLink from '@/components/IntentLink';
import type { GroupDirectoryEntry } from '@/lib/db/queries/groups';

type GroupCardProps = {
  group: GroupDirectoryEntry;
  /** Tells the card's clicks apart in PostHog (see components/DiscoverEvents.tsx) */
  discover?: string;
};

/** One group in the directory, or suggested on another group's page. */
export default function GroupCard({ group, discover }: GroupCardProps) {
  return (
    <IntentLink
      href={`/groups/${group.slug}`}
      data-ph-capture-attribute-discover={discover}
      className="group flex flex-col h-full p-4 bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 hover:border-brand-400 dark:hover:border-brand-500 hover:shadow-md hover:shadow-brand-600/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-50 dark:focus-visible:ring-offset-gray-950"
    >
      <h3 className="font-semibold text-gray-900 dark:text-gray-100 group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors">
        {group.name}
      </h3>
      {group.description && (
        <p className="mt-1 text-sm text-gray-600 dark:text-gray-400 line-clamp-2">
          {group.description}
        </p>
      )}
      <div className="mt-auto pt-3 space-y-1 text-xs">
        {group.upcomingCount > 0 && group.nextEventLabel ? (
          <p className="font-medium text-brand-600 dark:text-brand-400">
            Next: {group.nextEventLabel} · {group.upcomingCount} upcoming
          </p>
        ) : (
          <p className="text-gray-500 dark:text-gray-400">
            {group.lastEventLabel ? `Last event ${group.lastEventLabel}` : 'No events listed'}
          </p>
        )}
        {group.homeBase && (
          <p className="flex items-start gap-1 text-gray-500 dark:text-gray-400">
            <MapPin size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span className="line-clamp-1">{group.homeBase}</span>
          </p>
        )}
      </div>
    </IntentLink>
  );
}
