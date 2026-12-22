/** Upcoming events a group page shows before "Show N more"; only these carry a price and a summary. */
export const GROUP_UPCOMING_VISIBLE = 10;

/** An event this far past its start is no longer one to go to next. */
const STARTED_GRACE_MS = 60 * 60 * 1000;

/** `startsAt` is null when only the day is known, and such an event stays upcoming all day. */
export function hasStarted(startsAt: Date | string | null, now = Date.now()): boolean {
  return startsAt !== null && new Date(startsAt).getTime() < now - STARTED_GRACE_MS;
}

/**
 * Today's events are cached as upcoming until midnight, so a page viewed at noon sorts out the ones
 * that began this morning.
 */
export function splitStarted<T extends { startsAt: string | null }>(
  rows: T[],
  now = Date.now()
): { upcoming: T[]; started: T[] } {
  return {
    upcoming: rows.filter(({ startsAt }) => !hasStarted(startsAt, now)),
    started: rows.filter(({ startsAt }) => hasStarted(startsAt, now)),
  };
}
