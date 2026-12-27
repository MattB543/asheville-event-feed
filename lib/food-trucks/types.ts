/**
 * The shapes /food-trucks is built on (docs/food-trucks/01-v1-spec.md).
 *
 * Dates are Eastern `YYYY-MM-DD`; times are Eastern wall clock `HH:MM`, 24-hour.
 */

/** The cuisine chips on the page. Every truck has exactly one. */
export const TRUCK_CATEGORIES = [
  'Mexican & Latin',
  'BBQ & Southern',
  'Burgers & American',
  'Pizza & Italian',
  'Asian & Indian',
  'Caribbean & African',
  'Mediterranean & European',
  'Coffee & Drinks',
  'Sweets & Bakery',
  'Everything else',
] as const;
export type TruckCategory = (typeof TRUCK_CATEGORIES)[number];

/** One open period. `day` is 0 (Sunday) to 6; `close` can be past midnight, e.g. '01:00'. */
export interface OpenHours {
  day: number;
  open: string;
  close: string;
}

/** Where a truck that doesn't move is parked. */
export interface UsualSpot {
  /** The host business or a plain description: "Cellarest Beer Project" */
  name: string;
  address: string | null;
  town: string | null;
  lat: number | null;
  lng: number | null;
  /** Empty when the hours aren't published */
  hours: OpenHours[];
  /** The last day the hours are good for, `YYYY-MM-DD`: winter hours, say. After it they're unknown. */
  hoursUntil?: string;
  /** Dates it's closed whatever the hours say, inclusive: a holiday break, or its off season */
  closed?: { from: string; to: string }[];
  /** Where the spot and hours were read */
  sourceUrl: string;
  /** When someone last read them, `YYYY-MM-DD` */
  checkedOn: string;
}

/** An entry of data/food-trucks/trucks.json */
export interface FoodTruck {
  /** Stable slug. Stops refer to it, so never change one. */
  key: string;
  name: string;
  /** Other spellings calendars use, as written there */
  aliases: string[];
  category: TruckCategory;
  /** What it serves, short enough for one line: "Smash burgers and loaded fries" */
  serves: string | null;
  menuUrl: string | null;
  websiteUrl: string | null;
  instagramUrl: string | null;
  facebookUrl: string | null;
  orderUrl: string | null;
  /** As its own website lists it: '828-900-7703' */
  phone?: string;
  usualSpot: UsualSpot | null;
  /** Set when it isn't in Asheville every week: why, in one short line ("Often in Waynesville") */
  rare?: string;
  /** A caveat worth showing, on one line: "Mostly private catering", "Closed until March" */
  note: string | null;
  /** The part of its logo picture to show, as fractions, while the picture comes from `from` */
  logoCrop?: { from: string; x: number; y: number; w: number; h: number };
  /**
   * The number of its own Google Maps listing, checked by hand. Never the listing of a restaurant it
   * belongs to, a place it parks at or another business of the same name.
   */
  googleCid?: string;
  /** Its Facebook page is another business's too (its restaurant, say), so the score there isn't its own */
  facebookShared?: true;
}

export type ReviewSite = 'google' | 'facebook';

/** What a site's reviewers say of a truck */
export interface TruckReviews {
  /** Stars out of 5 on Google, the % who recommend it on Facebook */
  score: number;
  count: number;
  /** Where to read them */
  url: string;
}

/** A truck's approved logo, as the page gets it */
export interface TruckLogo {
  url: string;
  /** The colour around the logo, for the rest of its tile */
  bg: string;
}

/** An entry of data/food-trucks/places.json */
export interface Place {
  key: string;
  name: string;
  aliases: string[];
  address: string;
  town: string;
  lat: number;
  lng: number;
  url: string | null;
}

/** What a source reader returns for one truck on one date at one place. */
export interface RawStop {
  truckName: string;
  date: string;
  start: string | null;
  end: string | null;
  /** The place: its name as written, plus whatever else the source gives. A venue's own calendar leaves it out. */
  placeName?: string;
  address?: string;
  lat?: number;
  lng?: number;
  /** The stop's own page, when it has one */
  url?: string;
}

export interface StopSource {
  /** Stored on every row: never change one */
  key: string;
  /** Shown to visitors: "Highland Brewing" */
  name: string;
  /** The human page to link */
  pageUrl: string;
  /** A venue's calendar: the place (key in places.json) every stop is at */
  placeKey?: string;
  /** A truck's own schedule: the truck (key in trucks.json) every stop is of */
  truckKey?: string;
  /** Holds nothing but public food trucks, so an unknown name can be shown */
  trusted: boolean;
  /** Every public stop from `today` through `until`, inclusive. Throws when the page can't be read or recognized. */
  read(range: { today: string; until: string; signal: AbortSignal }): Promise<RawStop[]>;
}

/** A stop as the page gets it, merged across sources. */
export interface TruckStop {
  /** Null for a truck that isn't in the directory */
  truckKey: string | null;
  truckName: string;
  date: string;
  start: string | null;
  end: string | null;
  place: {
    key: string | null;
    name: string;
    address: string | null;
    town: string | null;
    lat: number | null;
    lng: number | null;
  };
  /** Who says so, best first */
  sources: { name: string; url: string }[];
}

export interface FoodTrucksData {
  trucks: FoodTruck[];
  /**
   * From today on, plus yesterday's that run past midnight. Sorted by date, start time (unknown
   * last), place, truck.
   */
  stops: TruckStop[];
  /** ISO time of the newest successful check, null before the first */
  updatedAt: string | null;
  /** Approved logos by truck key; a truck without one shows its food's picture */
  logos: Record<string, TruckLogo>;
  /** By truck key; a truck with no reviews we know of has no entry */
  reviews: Record<string, Partial<Record<ReviewSite, TruckReviews>>>;
}
