import { unstable_cache } from 'next/cache';
import { queryTop30CategoryEvents } from '@/lib/db/queries/events';
import { getTodayStringEastern } from '@/lib/utils/timezone';
import { mergeTop30CategoryEvents } from '@/lib/utils/top30Ranking';

/** Same depth the Top 30 page ranks from, so the ranks match it. */
const TOP30_CANDIDATE_LIMIT = 50;
const TOP30_VISIBLE_LIMIT = 30;

/** The overall Top 30 in order, as the Top 30 tab ranks it with no filters on. */
export async function getRankedTop30() {
  const candidates = await unstable_cache(
    async () => queryTop30CategoryEvents('overall', TOP30_CANDIDATE_LIMIT),
    // Keyed by the Eastern date, or a list cached before midnight would keep yesterday's events
    ['top30-overall-ranked', getTodayStringEastern()],
    { tags: ['events'], revalidate: 3600 }
  )();
  return mergeTop30CategoryEvents(candidates).slice(0, TOP30_VISIBLE_LIMIT);
}
