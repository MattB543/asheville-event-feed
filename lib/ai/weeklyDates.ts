import { getDateStringEastern } from '../utils/timezone';

// Count adjacent weeks on both sides of this occurrence. Midnight UTC here
// is just a calendar-day index, independent of the length of an Eastern day.
export function adjacentWeeks<T extends { startDate: Date }>(start: Date, candidates: T[]) {
  const index = (d: Date) => Date.parse(getDateStringEastern(d)) / 86400000;
  const day = index(start);
  const byDate = new Map(candidates.map((c) => [index(c.startDate), c]));
  const found: T[] = [];
  for (const step of [-7, 7]) {
    for (let d = day + step; byDate.has(d); d += step) found.push(byDate.get(d)!);
  }
  return found;
}
