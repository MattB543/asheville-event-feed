import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { liftSuppression, sendOnStream } from './postmark';

const EMAIL = {
  to: 'pat@example.com',
  subject: 'New: Quiz One',
  htmlBody: '<p>Hi</p>',
  textBody: 'Hi',
  stream: 'alerts',
  headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
};
const request = vi.fn<typeof fetch>();
const logged = vi.spyOn(console, 'error');

beforeEach(() => {
  vi.stubGlobal('fetch', request);
  vi.stubEnv('POSTMARK_API_KEY', 'test-key');
  vi.stubEnv('POSTMARK_FROM_EMAIL', 'hello@example.com');
  vi.stubEnv('EMAIL_OUTBOX_DIR', '');
  request.mockReset();
  logged.mockReset().mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const answers = (status: number, body: object) =>
  request.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));

describe('sendOnStream', () => {
  it('sends on the given stream with its headers, untracked', async () => {
    answers(200, { ErrorCode: 0 });
    expect(await sendOnStream(EMAIL)).toBe('sent');
    const [url, init] = request.mock.calls[0];
    expect(url).toBe('https://api.postmarkapp.com/email');
    expect(JSON.parse(init!.body as string)).toMatchObject({
      From: 'hello@example.com',
      To: 'pat@example.com',
      MessageStream: 'alerts',
      Headers: [{ Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' }],
      TrackOpens: false,
      TrackLinks: 'None',
    });
  });

  it('tells apart an address that is no longer delivered to, a refusal and not knowing', async () => {
    const quoted =
      'You tried to send to a recipient that has been marked as inactive: pat@example.com';
    answers(422, { ErrorCode: 406, Message: quoted });
    expect(await sendOnStream(EMAIL)).toBe('inactive');
    answers(422, { ErrorCode: 1235, Message: `No such stream, ${quoted}` });
    expect(await sendOnStream(EMAIL)).toBe('refused');
    answers(429, {});
    expect(await sendOnStream(EMAIL)).toBe('refused');
    answers(500, {});
    expect(await sendOnStream(EMAIL)).toBe('unknown');
    request.mockRejectedValueOnce(new Error(`socket closed for ${EMAIL.to}`));
    expect(await sendOnStream(EMAIL)).toBe('unknown');
    expect(JSON.stringify(logged.mock.calls)).not.toContain('pat@');
  });

  it('sends nothing without a key', async () => {
    vi.stubEnv('POSTMARK_API_KEY', '');
    expect(await sendOnStream(EMAIL)).toBe('refused');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('liftSuppression', () => {
  it('asks for one address on one stream, and never throws', async () => {
    request.mockRejectedValueOnce(new Error('down'));
    await liftSuppression('alerts', 'pat@example.com');
    const [url, init] = request.mock.calls[0];
    expect(url).toBe('https://api.postmarkapp.com/message-streams/alerts/suppressions/delete');
    expect(JSON.parse(init!.body as string)).toEqual({
      Suppressions: [{ EmailAddress: 'pat@example.com' }],
    });
    expect(JSON.stringify(logged.mock.calls)).not.toContain('pat@');
  });
});
