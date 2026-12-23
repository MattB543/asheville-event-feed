import { describe, expect, it } from 'vitest';
import { readArgs } from './args';

const read = (...args: string[]) => readArgs(args, ['one', 'two']);

describe('readArgs', () => {
  it('reads the options in any order', () => {
    expect(read()).toEqual({ dryRun: false, live: false, only: null });
    expect(read('--only', 'one,two', '--dry-run')).toEqual({
      dryRun: true,
      live: false,
      only: ['one', 'two'],
    });
    expect(read('--live').live).toBe(true);
  });

  it('refuses what it does not know, so a typo never becomes a full run', () => {
    expect(() => read('--dryrun')).toThrow('Unknown argument: --dryrun');
    expect(() => read('one')).toThrow('Unknown argument: one');
    expect(() => read('--only')).toThrow('(none given)');
    expect(() => read('--only', '--live')).toThrow('--live');
    expect(() => read('--only', 'one,three')).toThrow('three');
  });
});
