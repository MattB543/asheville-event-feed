import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env, isPostmarkEnabled } from '@/lib/config/env';
import { stripHtml } from '@/lib/utils/parsers';

interface EmailOptions {
  to: string;
  subject: string;
  htmlBody: string;
  textBody?: string;
}

interface PostmarkSendResponse {
  MessageID?: string;
}

interface PostmarkBatchResponseItem {
  ErrorCode?: number;
}

/**
 * Send an email via Postmark API.
 * Returns true if sent successfully, false if Postmark is not configured or failed.
 */
export async function sendEmail(options: EmailOptions): Promise<boolean> {
  if (!isPostmarkEnabled()) {
    console.log('[Postmark] Not configured, skipping email');
    return false;
  }

  const apiKey = env.POSTMARK_API_KEY!;
  const fromEmail = env.POSTMARK_FROM_EMAIL!;

  try {
    const response = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Postmark-Server-Token': apiKey,
      },
      body: JSON.stringify({
        From: fromEmail,
        To: options.to,
        Subject: options.subject,
        HtmlBody: options.htmlBody,
        TextBody: options.textBody || stripHtml(options.htmlBody),
        MessageStream: 'outbound',
      }),
    });

    if (!response.ok) {
      await logRefusal(response);
      return false;
    }

    const result = (await response.json()) as PostmarkSendResponse;
    console.log('[Postmark] Email sent successfully:', result.MessageID ?? 'unknown');
    return true;
  } catch (error) {
    console.error('[Postmark] Error sending email:', error);
    return false;
  }
}

/**
 * Send a batch of emails via Postmark API.
 * More efficient for sending multiple emails at once.
 * Returns the number of successfully sent emails.
 */
export async function sendBatchEmails(emails: EmailOptions[]): Promise<number> {
  if (!isPostmarkEnabled()) {
    console.log('[Postmark] Not configured, skipping batch email');
    return 0;
  }

  if (emails.length === 0) {
    return 0;
  }

  const apiKey = env.POSTMARK_API_KEY!;
  const fromEmail = env.POSTMARK_FROM_EMAIL!;

  // Postmark allows max 500 emails per batch
  const batches = chunk(emails, 500);
  let successCount = 0;

  for (const batch of batches) {
    try {
      const response = await fetch('https://api.postmarkapp.com/email/batch', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Postmark-Server-Token': apiKey,
        },
        body: JSON.stringify(
          batch.map((email) => ({
            From: fromEmail,
            To: email.to,
            Subject: email.subject,
            HtmlBody: email.htmlBody,
            TextBody: email.textBody || stripHtml(email.htmlBody),
            MessageStream: 'outbound',
          }))
        ),
      });

      if (!response.ok) {
        await logRefusal(response);
        continue;
      }

      const results = (await response.json()) as PostmarkBatchResponseItem[];
      const batchSuccess = Array.isArray(results)
        ? results.filter((r) => r.ErrorCode === 0).length
        : 0;
      successCount += batchSuccess;
      console.log(`[Postmark] Batch sent: ${batchSuccess}/${batch.length} successful`);
    } catch (error) {
      console.error('[Postmark] Error sending batch:', error);
    }
  }

  return successCount;
}

/**
 * What became of one email. `inactive`: Postmark won't deliver to this address any more (it
 * bounced, complained or unsubscribed). `refused`: it was not sent, for some other reason.
 * `unknown`: the connection or Postmark failed midway, so it may have gone out.
 */
export type SendOutcome = 'sent' | 'inactive' | 'refused' | 'unknown';

interface StreamEmail extends EmailOptions {
  textBody: string;
  stream: string;
  headers?: Record<string, string>;
}

const INACTIVE_RECIPIENT = 406;

/** Log why Postmark didn't take an email, by its code: its error text can quote the address. */
async function logRefusal(response: Response): Promise<number | undefined> {
  const body = (await response.json().catch(() => null)) as { ErrorCode?: number } | null;
  console.error(`[Postmark] Not sent: HTTP ${response.status}, error code ${body?.ErrorCode}`);
  return body?.ErrorCode;
}

/**
 * Send one email on a given message stream and say what happened, for callers that must not send
 * twice. Neither the address nor Postmark's error text, which can quote it, is ever logged.
 */
export async function sendOnStream(email: StreamEmail): Promise<SendOutcome> {
  // Tests and local setups: a folder to write emails to instead of sending them
  if (process.env.EMAIL_OUTBOX_DIR && !process.env.VERCEL) {
    await mkdir(process.env.EMAIL_OUTBOX_DIR, { recursive: true });
    const file = `${Date.now()}-${randomUUID().slice(0, 8)}.json`;
    await writeFile(path.join(process.env.EMAIL_OUTBOX_DIR, file), JSON.stringify(email, null, 2));
    return 'sent';
  }
  if (!isPostmarkEnabled()) return 'refused';

  try {
    const response = await postmark('/email', {
      From: env.POSTMARK_FROM_EMAIL,
      To: email.to,
      Subject: email.subject,
      HtmlBody: email.htmlBody,
      TextBody: email.textBody,
      MessageStream: email.stream,
      Headers: Object.entries(email.headers ?? {}).map(([Name, Value]) => ({ Name, Value })),
      // Opens and clicks aren't tracked, and the private links stay as they are
      TrackOpens: false,
      TrackLinks: 'None',
    });
    if (response.ok) return 'sent';
    if ((await logRefusal(response)) === INACTIVE_RECIPIENT) return 'inactive';
    return response.status < 500 ? 'refused' : 'unknown';
  } catch (error) {
    console.error('[Postmark] Send failed:', error instanceof Error ? error.name : 'unknown error');
    return 'unknown';
  }
}

/**
 * Lift Postmark's block on an address that unsubscribed or bounced on a stream, once its owner has
 * confirmed that they want the emails again. False when it stays: a spam complaint can't be lifted,
 * and the next send then comes back `inactive`.
 */
export async function liftSuppression(stream: string, email: string): Promise<boolean> {
  if ((process.env.EMAIL_OUTBOX_DIR && !process.env.VERCEL) || !isPostmarkEnabled()) return true;
  try {
    const response = await postmark(
      `/message-streams/${encodeURIComponent(stream)}/suppressions/delete`,
      { Suppressions: [{ EmailAddress: email }] }
    );
    // Postmark answers 200 and says here whether it did it
    const body = (await response.json()) as { Suppressions?: { Status?: string }[] };
    if (response.ok && body.Suppressions?.[0]?.Status !== 'Failed') return true;
    console.error(`[Postmark] Could not lift a suppression: HTTP ${response.status}`);
  } catch {
    console.error('[Postmark] Could not lift a suppression');
  }
  return false;
}

function postmark(endpoint: string, body: unknown): Promise<Response> {
  return fetch(`https://api.postmarkapp.com${endpoint}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Postmark-Server-Token': env.POSTMARK_API_KEY!,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
}

/**
 * Helper to chunk arrays for batch processing.
 */
function chunk<T>(arr: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(arr.length / size) }, (_, i) =>
    arr.slice(i * size, i * size + size)
  );
}
