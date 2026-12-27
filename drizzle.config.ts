import { defineConfig } from 'drizzle-kit';
import { env } from './lib/config/env';

// Prefer DIRECT db connection (5432) for migrations/introspection,
// not the pooler (6543), if you're currently using pooler.
function getDirectDatabaseUrl(): string {
  const url = env.DATABASE_URL;
  if (process.argv.slice(2).find((arg) => !arg.startsWith('-')) === 'push') {
    const target = new URL(url);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname.toLowerCase()) ||
      target.searchParams.has('host') ||
      target.searchParams.has('hostaddr')
    ) {
      throw new Error(
        'Schema push is local only. Apply reviewed SQL migrations on hosted databases.'
      );
    }
  }
  // Replace pooler port (6543) with direct port (5432)
  return url.replace(/:6543\//, ':5432/');
}

export default defineConfig({
  schema: './lib/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: getDirectDatabaseUrl(),
  },
  schemaFilter: 'public',
});
