/** Validate the effective connection after .env and TEST_DATABASE_URL have loaded.
 * A database name alone does not say where a connection goes. */
export function assertLocalDatabase(url: string | undefined, testOnly = false) {
  let target: URL | undefined;
  try {
    if (url) target = new URL(url);
  } catch {
    /* Never print the connection string. */
  }
  if (
    !target ||
    !['postgresql:', 'postgres:'].includes(target.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname.toLowerCase()) ||
    !/^\/[a-z0-9_-]+$/i.test(target.pathname) ||
    [...target.searchParams.keys()].some((key) => !['sslmode', 'connect_timeout'].includes(key))
  ) {
    throw new Error(
      'This command requires a local PostgreSQL database. Apply reviewed SQL migrations on hosted databases.'
    );
  }
  if (testOnly && !target.pathname.endsWith('_test')) {
    throw new Error('Scraper test writes require a local TEST_DATABASE_URL ending in _test.');
  }
}
