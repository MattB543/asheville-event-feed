// Score tier for filtering events by quality
export type ScoreTier = 'hidden' | 'quality' | 'outstanding';

/** The lowest score in the feed's Top events view, its default */
export const TOP_EVENT_SCORE = 15;

// Get the score tier for an event based on its score
export function getEventScoreTier(score: number | null | undefined): ScoreTier {
  if (score === null || score === undefined) return 'hidden'; // null excluded from top events
  if (score < TOP_EVENT_SCORE) return 'hidden'; // Common: 0-14
  if (score <= 18) return 'quality'; // Quality: 15-18
  return 'outstanding'; // Outstanding: 19+
}
