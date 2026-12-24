import { describe, expect, it } from 'vitest';
import {
  calculateFinalScores,
  formatCuratorBoosts,
  visibleOverride,
  type ScoreOverride,
} from './scoreCalculation';

const AI = { rarity: 4, unique: 5, magnitude: 9 };
const OVERRIDE: ScoreOverride = {
  adminOverrides: { rarity: 2, reason: 'Private note', setBy: 'admin-id', setAt: '2026-12-01' },
  curatorBoosts: [
    { curatorId: 'curator-1', unique: 2, boostedAt: '2026-12-02' },
    { curatorId: 'curator-2', unique: 1, magnitude: -1, boostedAt: '2026-12-03' },
  ],
};

describe('visibleOverride', () => {
  it('gives an admin all of it and a visitor none', () => {
    expect(visibleOverride(OVERRIDE, 'admin')).toEqual(OVERRIDE);
    expect(visibleOverride(OVERRIDE, 'visitor')).toBeNull();
    expect(visibleOverride(null, 'curator')).toBeNull();
  });

  it('shows a curator the same scores, but not who changed them, when or why', () => {
    const seen = visibleOverride(OVERRIDE, 'curator');
    expect(calculateFinalScores(AI, seen)).toEqual(calculateFinalScores(AI, OVERRIDE));
    expect(formatCuratorBoosts(seen?.curatorBoosts)).toBe(
      formatCuratorBoosts(OVERRIDE.curatorBoosts)
    );
    expect(JSON.stringify(seen)).not.toMatch(/Private|admin-id|curator-\d|2026/);
  });
});
