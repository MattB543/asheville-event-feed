import { describe, expect, it } from 'vitest';
import { relatedGroups } from './relatedGroups';

const group = (
  slug: string,
  description: string,
  { category = 'outdoors', upcomingCount = 0 }: { category?: string; upcomingCount?: number } = {}
) => ({ slug, name: slug.replaceAll('-', ' '), description, category, upcomingCount });

const HIKERS = group('ridge-hikers', 'Weekend hiking on mountain trails.');
const slugs = (groups: { slug: string }[]) => groups.map(({ slug }) => slug);

describe('relatedGroups', () => {
  it('puts the group that does the same thing first, whatever words every listing shares', () => {
    const groups = [
      HIKERS,
      group('pub-runners', 'A group that meets weekly in Asheville to run.'),
      group('trail-walkers', 'Easy hiking on local trails.'),
      group('bike-crew', 'A group that meets weekly in Asheville to ride.'),
    ];
    expect(slugs(relatedGroups('ridge-hikers', groups))[0]).toBe('trail-walkers');
  });

  it('puts the closest first, then the others with something coming up', () => {
    const groups = [
      HIKERS,
      group('mountain-hikers', 'Weekend hiking on mountain trails.'),
      group('a-hikers', 'Hiking trails.'),
      group('b-hikers', 'Hiking trails.', { upcomingCount: 2 }),
      group('knitters', 'Yarn and needles.', { category: 'arts_books' }),
    ];
    expect(slugs(relatedGroups('ridge-hikers', groups))).toEqual([
      'mountain-hikers',
      'b-hikers',
      'a-hikers',
    ]);
  });

  it('suggests support groups only to each other, and only close matches', () => {
    const groups = [
      group('ymca-bridge', 'Cards at the Ferguson YMCA.', { category: 'games_hobbies' }),
      group('ymca-grief', 'Grief support at the Ferguson YMCA.', { category: 'support' }),
      group('loss-circle', 'Grief support after a loss.', { category: 'support' }),
      group('quit-smoking', 'For anyone giving up nicotine.', {
        category: 'support',
        upcomingCount: 5,
      }),
    ];
    expect(relatedGroups('ymca-bridge', groups)).toEqual([]);
    expect(slugs(relatedGroups('loss-circle', groups))).toEqual(['ymca-grief']);
    expect(relatedGroups('quit-smoking', groups)).toEqual([]);
  });

  it('never suggests the group itself, stops at the limit, and copes with an unknown slug', () => {
    const groups = Array.from({ length: 9 }, (_, i) => group(`hikers-${i}`, 'Hiking.'));
    const related = slugs(relatedGroups('hikers-3', groups));
    expect(related).toHaveLength(6);
    expect(related).not.toContain('hikers-3');
    expect(relatedGroups('gone', groups)).toEqual([]);
  });
});
