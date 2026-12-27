import { expect, it, vi } from 'vitest';
import { GET } from './route';
import { getLatestJobRuns } from '@/lib/cron/jobTracker';

vi.mock('@/lib/cron/jobTracker', async (original) => ({
  ...(await original<typeof import('@/lib/cron/jobTracker')>()),
  getLatestJobRuns: vi.fn(),
}));

it.each(['success', 'failed'] as const)(
  'exposes timing but keeps %s details private',
  async (status) => {
    vi.mocked(getLatestJobRuns).mockResolvedValueOnce([
      {
        jobName: 'ai',
        status,
        startedAt: new Date(),
        completedAt: null,
        durationMs: 123,
        result: { error: 'private', stack: 'private', nested: { field: 'private' } },
      },
    ]);
    const response = await GET();
    const data = await response.json();
    expect(data.jobs).toContainEqual(
      expect.objectContaining({
        name: 'ai',
        lastRun: expect.objectContaining({ status, durationMs: 123, result: null }),
      })
    );
    expect(JSON.stringify(data)).not.toContain('"private"');
  }
);

it('keeps the query exception out of public error responses', async () => {
  vi.mocked(getLatestJobRuns).mockRejectedValueOnce(new Error('sample private query'));
  const response = await GET();
  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain('sample private query');
});
