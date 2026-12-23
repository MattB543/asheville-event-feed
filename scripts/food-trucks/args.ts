export interface ScriptArgs {
  /** Read and print, use no database */
  dryRun: boolean;
  /** Write to a database that isn't local */
  live: boolean;
  /** Just these keys; null for all of them */
  only: string[] | null;
}

/**
 * The options the food truck scripts take. Throws on anything else, so a typo can't turn a run for
 * one key into a run for all of them. `keys` is what --only can name.
 */
export function readArgs(args: string[], keys: string[]): ScriptArgs {
  const read: ScriptArgs = { dryRun: false, live: false, only: null };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dry-run') read.dryRun = true;
    else if (args[i] === '--live') read.live = true;
    else if (args[i] === '--only') {
      const only = (args[++i] ?? '').split(',').filter(Boolean);
      const unknown = only.filter((key) => !keys.includes(key));
      if (only.length === 0 || unknown.length > 0) {
        throw new Error(
          `--only needs known keys: ${unknown.join(', ') || '(none given)'}. Known: ${keys.join(', ')}`
        );
      }
      read.only = only;
    } else throw new Error(`Unknown argument: ${args[i]}`);
  }
  return read;
}
