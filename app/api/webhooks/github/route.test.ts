import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST } from './route';

const SECRET = 'test-secret';
// An unmerged PR: accepted past the signature check, then ignored, so nothing is posted
const body = JSON.stringify({
  action: 'closed',
  pull_request: { number: 1, merged: false, merged_at: null, base: { ref: 'main' } },
});
const sign = (text: string, secret = SECRET) =>
  `sha256=${createHmac('sha256', secret).update(text).digest('hex')}`;
const deliver = (signature?: string) =>
  POST(
    new NextRequest('http://localhost/api/webhooks/github', {
      method: 'POST',
      body,
      headers: {
        'x-github-event': 'pull_request',
        ...(signature ? { 'x-hub-signature-256': signature } : {}),
      },
    })
  );

describe('GitHub webhook', () => {
  beforeEach(() => {
    process.env.GITHUB_WEBHOOK_SECRET = SECRET;
  });
  afterEach(() => {
    delete process.env.GITHUB_WEBHOOK_SECRET;
  });

  it('refuses a delivery without a signature or with a wrong one', async () => {
    expect((await deliver()).status).toBe(401);
    expect((await deliver(sign(body, 'another-secret'))).status).toBe(401);
    expect((await deliver('sha256=00')).status).toBe(401);
  });

  it('refuses every delivery while the site has no secret', async () => {
    delete process.env.GITHUB_WEBHOOK_SECRET;
    expect((await deliver(sign(body))).status).toBe(401);
  });

  it('takes a correctly signed delivery', async () => {
    const response = await deliver(sign(body));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ignored: true });
  });
});
