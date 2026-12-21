import { unstable_cache } from 'next/cache';
import { queryTop30CategoryEvents } from '@/lib/db/queries/events';
import { mergeTop30CategoryEvents } from '@/lib/utils/top30Ranking';

/** Same depth the Top 30 page ranks from, so the ranks match it. */
const TOP30_CANDIDATE_LIMIT = 50;
const TOP30_VISIBLE_LIMIT = 30;

const getTop30OverallCandidates = unstable_cache(
  async () => queryTop30CategoryEvents('overall', TOP30_CANDIDATE_LIMIT),
  ['news-end-cap-top30-overall'],
  { tags: ['events'], revalidate: 3600 }
);

/** The overall Top 30 in order, as the Top 30 tab ranks it with no filters on. */
export async function getRankedTop30() {
  return mergeTop30CategoryEvents(await getTop30OverallCandidates()).slice(0, TOP30_VISIBLE_LIMIT);
}
