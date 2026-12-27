import { env } from '../lib/config/env';
import { assertLocalDatabase } from '../lib/config/localDatabase';
export function requireLocalDatabase(testOnly = false) {
  assertLocalDatabase(env.DATABASE_URL, testOnly);
}
