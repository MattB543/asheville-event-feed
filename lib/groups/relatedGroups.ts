/**
 * "Groups like this one" on a group page: the groups whose names and descriptions share the most
 * telling words with it (TF-IDF, so "meditation" counts and "group" doesn't), nudged towards its own
 * category and towards groups that have something coming up. Pure, and cheap enough to work out per
 * request: the whole directory is about 400 short texts.
 */

interface RelatableGroup {
  slug: string;
  name: string;
  description: string | null;
  category: string;
  upcomingCount: number;
}

/** Added when the category matches, so a group with no close match still gets its own kind */
const SAME_CATEGORY = 0.12;
/** Support groups less alike than this aren't suggested: a loose match there reads as careless */
const CLOSE_SUPPORT_MATCH = 0.1;
/** Two thirds of the directory has nothing scheduled, which is no use to someone looking now */
const HAS_UPCOMING = 1.5;

/** Words nearly every listing uses, whatever the group is about */
const STOP_WORDS = new Set(
  (
    'a an and are as at by for from in into is it its of on or that the their them they this to who ' +
    'with where while whose around open all people person group groups meetup club community ' +
    'asheville avl wnc western north carolina blue ridge area local meets meet meeting gather gathers ' +
    'gathering gatherings held hosts hosted hosting events event monthly weekly regular regularly ' +
    'welcome welcomes newcomers members new free every each other others also not than more such ' +
    'including include includes different various support supports peer'
  ).split(' ')
);

/** Enough to match "hikers" with "hiker" and "writing" with "writ(e)s"; not a real stemmer */
function stem(word: string): string {
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function words(text: string | null): string[] {
  return (text ?? '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
    .map(stem);
}

/** A word in the name says more about the group than one in the description */
function wordCounts(group: RelatableGroup): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of words(group.name)) counts.set(word, (counts.get(word) ?? 0) + 2);
  for (const word of words(group.description)) counts.set(word, (counts.get(word) ?? 0) + 1);
  return counts;
}

/** Each group's words weighted by how rare they are, scaled to length 1. */
function weigh(groups: RelatableGroup[]): Map<string, number>[] {
  const counts = groups.map(wordCounts);
  const usedBy = new Map<string, number>();
  for (const words of counts) {
    for (const word of words.keys()) usedBy.set(word, (usedBy.get(word) ?? 0) + 1);
  }
  return counts.map((words) => {
    const weights = new Map<string, number>();
    let squares = 0;
    for (const [word, count] of words) {
      const weight = (1 + Math.log(count)) * Math.log(groups.length / (usedBy.get(word) ?? 1));
      weights.set(word, weight);
      squares += weight * weight;
    }
    const length = Math.sqrt(squares) || 1;
    for (const [word, weight] of weights) weights.set(word, weight / length);
    return weights;
  });
}

function similarity(a: Map<string, number>, b: Map<string, number>): number {
  let sum = 0;
  for (const [word, weight] of a) sum += weight * (b.get(word) ?? 0);
  return sum;
}

const MAX_SUGGESTIONS = 6;

/**
 * Up to six groups to suggest on the page of `slug`: the closest match, then the others with
 * something coming up, then the rest; none when it isn't in `groups`.
 *
 * Support groups are only ever suggested on each other's pages, and only close matches, closest
 * first: someone reading about a grief group needs the right group, not a busier one.
 */
export function relatedGroups<T extends RelatableGroup>(slug: string, groups: T[]): T[] {
  const index = groups.findIndex((group) => group.slug === slug);
  if (index === -1) return [];
  const viewed = groups[index];
  const isSupport = viewed.category === 'support';
  const weights = weigh(groups);
  const isBusy = (group: T) => group.upcomingCount > 0;

  const candidates = groups
    .map((group, i) => ({
      group,
      closeness:
        similarity(weights[index], weights[i]) +
        (group.category === viewed.category ? SAME_CATEGORY : 0),
    }))
    .filter(
      ({ group, closeness }) =>
        group.slug !== slug && closeness > 0 && (group.category === 'support') === isSupport
    )
    // Ties by slug, so the page is the same on every render
    .sort((a, b) => b.closeness - a.closeness || (a.group.slug < b.group.slug ? -1 : 1));

  if (isSupport) {
    return candidates
      .filter(({ closeness }) => closeness >= SAME_CATEGORY + CLOSE_SUPPORT_MATCH)
      .slice(0, MAX_SUGGESTIONS)
      .map(({ group }) => group);
  }

  const [closest, ...others] = candidates;
  if (!closest) return [];
  const boosted = ({ group, closeness }: (typeof others)[number]) =>
    closeness * (isBusy(group) ? HAS_UPCOMING : 1);
  const next = others
    .sort((a, b) => boosted(b) - boosted(a))
    .slice(0, MAX_SUGGESTIONS - 1)
    .map(({ group }) => group);
  return [closest.group, ...next.filter(isBusy), ...next.filter((group) => !isBusy(group))];
}
