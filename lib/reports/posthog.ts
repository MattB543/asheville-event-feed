/** Reads PostHog with HogQL. Needs a personal API key that can read queries; the site's own key only sends. */

const HOST = 'https://us.posthog.com';
const TIMEOUT_MS = 60_000;

export function isPosthogReadable(): boolean {
  return !!(process.env.POSTHOG_PERSONAL_API_KEY && process.env.POSTHOG_PROJECT_ID);
}

/**
 * Rows of a HogQL query, each an array in the order of its SELECT. Put `{filters}` in its WHERE to
 * leave out bots: that is where PostHog applies the project's "internal and test users" filter.
 */
export async function hogql(query: string): Promise<unknown[][]> {
  const response = await fetch(`${HOST}/api/projects/${process.env.POSTHOG_PROJECT_ID}/query/`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.POSTHOG_PERSONAL_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query: { kind: 'HogQLQuery', query, filters: { filterTestAccounts: true } },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(
      `PostHog answered ${response.status}: ${(await response.text()).slice(0, 200)}`
    );
  }
  return ((await response.json()) as { results: unknown[][] }).results;
}
