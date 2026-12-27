import { beforeEach, expect, it, vi } from 'vitest';

const sendDueEmails = vi.fn();
const failCronJob = vi.fn();
const completeCronJob = vi.fn();
const sendEmailAlertsFailedNotification = vi.fn();
vi.mock('@/lib/emails/send', () => ({ sendDueEmails }));
vi.mock('@/lib/cron/jobTracker', () => ({
  startCronJob: () => Promise.resolve('run'),
  completeCronJob,
  failCronJob,
}));
vi.mock('@/lib/notifications/slack', () => ({ sendEmailAlertsFailedNotification }));

const { GET } = await import('./route');
const run = () =>
  GET(
    new Request('https://www.avlgo.com/api/cron/email-alerts', {
      headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
    })
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CRON_SECRET', 'a-secret-only-for-tests');
  vi.stubEnv('POSTMARK_API_KEY', 'test-key');
  vi.stubEnv('POSTMARK_FROM_EMAIL', 'hello@example.com');
  vi.stubEnv('EMAIL_POSTAL_ADDRESS', '1 Example St, Asheville, NC');
});

it('says nothing on Slack about a run that went well', async () => {
  sendDueEmails.mockResolvedValue({ due: 12, sent: 12 });
  expect((await run()).status).toBe(200);
  expect(completeCronJob).toHaveBeenCalledOnce();
  expect(sendEmailAlertsFailedNotification).not.toHaveBeenCalled();
});

it('tells Slack when a run ends with a problem, or breaks, but not about anyone', async () => {
  sendDueEmails.mockResolvedValueOnce({ due: 12, sent: 3, problem: 'Ran out of time' });
  expect((await run()).status).toBe(500);
  expect(sendEmailAlertsFailedNotification).toHaveBeenLastCalledWith('Ran out of time');

  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  sendDueEmails.mockRejectedValueOnce(new Error('something about pat@example.com'));
  expect((await run()).status).toBe(500);
  logged.mockRestore();
  expect(sendEmailAlertsFailedNotification).toHaveBeenLastCalledWith(
    'The job broke before it finished'
  );
  expect(failCronJob).toHaveBeenCalledTimes(2);
});

it('records the heartbeat even when alert delivery is disabled', async () => {
  vi.stubEnv('EMAIL_POSTAL_ADDRESS', '');
  expect((await run()).status).toBe(200);
  expect(completeCronJob).toHaveBeenCalledWith('run', expect.objectContaining({ skipped: true }));
  expect(sendDueEmails).not.toHaveBeenCalled();
});
