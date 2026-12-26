import { createHmac, timingSafeEqual } from 'node:crypto';
import { after, NextResponse, type NextRequest } from 'next/server';
import { isClaudeEnabled } from '@/lib/ai/provider-clients';
import { isSlackEnabled } from '@/lib/config/env';
import { summarizePr } from '@/lib/reports/prSummary';
import { sendPrSummaryNotification } from '@/lib/notifications/slack';

export const maxDuration = 120;

interface PullRequestEvent {
  action?: string;
  pull_request?: {
    number: number;
    title: string;
    body: string | null;
    html_url: string;
    user: { login: string } | null;
    merged: boolean;
    merged_at: string | null;
    base: { ref: string };
  };
}

/** GitHub signs each delivery with the webhook's secret; anything else is refused */
function signedByGitHub(body: string, signature: string | null): boolean {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret || !signature) return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(body).digest('hex')}`);
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// GitHub calls this for pull request events (the repo's webhook settings). A PR merged into main
// gets a plain summary in Slack, written after the reply since GitHub waits only 10 seconds.
export async function POST(request: NextRequest) {
  const body = await request.text();
  if (!signedByGitHub(body, request.headers.get('x-hub-signature-256'))) {
    return new NextResponse('Unauthorized', { status: 401 });
  }
  if (request.headers.get('x-github-event') !== 'pull_request') {
    return NextResponse.json({ ignored: true });
  }

  const { action, pull_request: pr } = JSON.parse(body) as PullRequestEvent;
  if (action !== 'closed' || !pr?.merged || !pr.merged_at || pr.base.ref !== 'main') {
    return NextResponse.json({ ignored: true });
  }
  if (!isSlackEnabled() || !isClaudeEnabled()) {
    return NextResponse.json({ skipped: true, reason: 'Slack or Claude not set' });
  }

  const merged = {
    number: pr.number,
    title: pr.title,
    body: pr.body ?? '',
    url: pr.html_url,
    author: pr.user?.login ?? '',
    mergedAt: pr.merged_at,
  };
  after(async () => {
    // Without a summary the merge is still posted, so none goes unmentioned
    const summary = await summarizePr(merged).catch((error: unknown) => {
      console.error(`[GitHubWebhook] #${merged.number} could not be summarized:`, error);
      return null;
    });
    if (!(await sendPrSummaryNotification(merged, summary ?? '• Summary unavailable.'))) {
      console.error(`[GitHubWebhook] #${merged.number} was not posted`);
    }
  });
  return NextResponse.json({ accepted: merged.number });
}
