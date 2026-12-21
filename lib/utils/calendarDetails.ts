import { SITE_URL } from '@/lib/seo/site';

/**
 * What a saved calendar entry says: the start of the description, then the way back to the
 * event's page and to the Top 30. Only the description is cut short, never the links.
 */
export function calendarDetails(
  description: string | null | undefined,
  pageUrl: string | undefined
): string {
  const parts = [
    description?.slice(0, 500),
    pageUrl && `On AVL GO: ${pageUrl}\nMore events: ${SITE_URL}/events/top30`,
  ];
  return parts.filter(Boolean).join('\n\n');
}
