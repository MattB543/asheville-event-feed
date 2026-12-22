import { env } from '../../lib/config/env';

/** Scripts write only to a local database unless told --live */
export function checkDatabase(args: string[]): void {
  const host = new URL(env.DATABASE_URL).hostname;
  console.log(`Writing to the database at ${host}`);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host) && !args.includes('--live')) {
    throw new Error(`${host} is not a local database. Add --live to write to it.`);
  }
}
