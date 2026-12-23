import trucksFile from '@/data/food-trucks/trucks.json';
import placesFile from '@/data/food-trucks/places.json';
import type { FoodTruck, Place } from './types';

/** The two hand-edited files behind /food-trucks. directory.test.ts checks what's in them. */
export const FOOD_TRUCKS = trucksFile as unknown as FoodTruck[];
export const FOOD_TRUCK_PLACES = placesFile as unknown as Place[];
