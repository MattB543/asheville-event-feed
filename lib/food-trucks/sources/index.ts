import type { StopSource } from '../types';
import { INSTAGRAM_SOURCES, isInstagramEnabled } from './instagram';
import { TRUCK_SOURCES } from './trucks';
import { VENUE_SOURCES } from './venues';

/** Every source there is: the page needs them all to show the stops already stored */
export const FOOD_TRUCK_SOURCES: StopSource[] = [
  ...VENUE_SOURCES,
  ...TRUCK_SOURCES,
  ...INSTAGRAM_SOURCES,
];

/** The ones a refresh can read here */
export const sourcesToRead = (): StopSource[] =>
  isInstagramEnabled() ? FOOD_TRUCK_SOURCES : [...VENUE_SOURCES, ...TRUCK_SOURCES];
