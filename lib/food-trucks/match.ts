import type { FoodTruck, Place } from './types';

/**
 * Finds the directory entry a calendar means by the name it wrote. Names match exactly once
 * normalized, never by similarity: a spelling this misses is added to the entry's `aliases`.
 */

const NOISE = /\b(?:food ?trucks?|the|llc)\b/g;

/** "The Café Olé Food Truck, LLC" -> "cafe ole" */
export function normalizeName(name: string): string {
  const plain = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[&+]/g, ' and ')
    .replace(/['’‘`.]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  // A name that is nothing but noise ("The Food Truck") keeps it
  return plain.replace(NOISE, ' ').replace(/\s+/g, ' ').trim() || plain;
}

const STREET_WORDS: Record<string, string> = {
  street: 'st',
  avenue: 'ave',
  road: 'rd',
  drive: 'dr',
  boulevard: 'blvd',
  highway: 'hwy',
  lane: 'ln',
  court: 'ct',
  place: 'pl',
  circle: 'cir',
  parkway: 'pkwy',
  square: 'sq',
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
};

/** "12 North Main Street, Weaverville, NC" -> "12 n main st weaverville nc" */
function normalizeAddress(address: string): string {
  return address
    .toLowerCase()
    .replace(/[.'’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .map((word) => STREET_WORDS[word] ?? word)
    .join(' ');
}

/** The number and street of an address, or null when it doesn't start with a number. */
export function normalizeStreet(address: string): string | null {
  const street = normalizeAddress(address.split(',')[0]).replace(/ (?:suite|ste|unit) \w+$/, '');
  return /^\d+[a-z]? [a-z0-9]/.test(street) ? street : null;
}

/** What can follow the street without naming a town */
const NOT_A_TOWN =
  /\b(?:(?:suite|ste|unit) \w+|nc|north carolina|n carolina|usa|\d{5}(?: \d{4})?)\b/g;

interface Entry {
  key: string;
  name: string;
  aliases: string[];
}

/** Throws when two entries share a key or a normalized name, since either would match at random. */
function indexByName<T extends Entry>(entries: T[]): Map<string, T> {
  const keys = new Set<string>();
  const byName = new Map<string, T>();
  for (const entry of entries) {
    if (keys.has(entry.key)) throw new Error(`Two directory entries have the key "${entry.key}"`);
    keys.add(entry.key);
    for (const name of [entry.name, ...entry.aliases]) {
      const normalized = normalizeName(name);
      if (!normalized) throw new Error(`"${entry.key}" has an empty name or alias`);
      const other = byName.get(normalized);
      if (other && other !== entry) {
        throw new Error(`"${other.key}" and "${entry.key}" are both called "${normalized}"`);
      }
      byName.set(normalized, entry);
    }
  }
  return byName;
}

export function truckMatcher(trucks: FoodTruck[]): (name: string) => FoodTruck | null {
  const byName = indexByName(trucks);
  return (name) => byName.get(normalizeName(name)) ?? null;
}

/**
 * Matches a place by name, unless the address is another place's: that one wins. One given only as
 * an address (in either field) matches on the number and street, unless the address names another
 * town or two places share it.
 */
export function placeMatcher(
  places: Place[]
): (place: { name?: string; address?: string }) => Place | null {
  const byName = indexByName(places);
  const streets = places.flatMap((place) => {
    const street = normalizeStreet(place.address);
    return street ? [{ place, street, town: normalizeAddress(place.town) }] : [];
  });

  function byAddress(address: string): Place | null {
    const full = normalizeAddress(address);
    const found = streets.filter(({ street, town }) => {
      if (!`${full} `.startsWith(`${street} `)) return false;
      const rest = full.slice(street.length).replace(NOT_A_TOWN, ' ').trim();
      return rest === '' || ` ${rest} `.includes(` ${town} `);
    });
    return found.length === 1 ? found[0].place : null;
  }

  return ({ name, address }) => {
    const named = name ? byName.get(normalizeName(name)) : undefined;
    if (named) return (address && byAddress(address)) || named;
    // A name we don't know is some other place, even at an address we do
    if (name && !normalizeStreet(name)) return null;
    const street = name || address;
    return street ? byAddress(street) : null;
  };
}
