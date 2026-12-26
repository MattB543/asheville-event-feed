/** The repo's merged pull requests, from GitHub's public API (the repo is public, so no token) */

const REPO = 'MattB543/asheville-event-feed';
const TIMEOUT_MS = 15_000;

export interface MergedPr {
  number: number;
  title: string;
  body: string;
  url: string;
  author: string;
  mergedAt: string;
}

interface ApiPr {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  user: { login: string } | null;
  merged_at: string | null;
  base: { ref: string };
}

/** Pull requests merged into main after `since` (ISO), oldest first; looks at the 50 most recently updated */
export async function mergedSince(since: string): Promise<MergedPr[]> {
  const response = await fetch(
    `https://api.github.com/repos/${REPO}/pulls?state=closed&sort=updated&direction=desc&per_page=50`,
    {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'avlgo-reports' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }
  );
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const prs = (await response.json()) as ApiPr[];
  return (
    prs
      // One merged into another branch reaches main later, with that branch's own PR
      .filter(
        (pr): pr is ApiPr & { merged_at: string } =>
          !!pr.merged_at && pr.merged_at > since && pr.base.ref === 'main'
      )
      .sort((a, b) => a.merged_at.localeCompare(b.merged_at))
      .map((pr) => ({
        number: pr.number,
        title: pr.title,
        body: pr.body ?? '',
        url: pr.html_url,
        author: pr.user?.login ?? '',
        mergedAt: pr.merged_at,
      }))
  );
}
