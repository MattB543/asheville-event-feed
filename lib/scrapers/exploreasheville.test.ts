import { afterEach, expect, it, vi } from 'vitest';
import { fetchEventDescription } from './exploreasheville';
import { DEFAULT_FETCH_TIMEOUT_MS } from '../utils/retry';
import { execFile } from 'node:child_process';
vi.mock('node:child_process', async (original) => ({
  ...(await original<object>()),
  execFile: vi.fn(
    (
      _file: string,
      _args: string[],
      _options: unknown,
      done: (err: null, result: { stdout: string }) => void
    ) => done(null, { stdout: '<html></html>' })
  ),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it('passes the same-site detail URL as one literal argument without shell or glob expansion', async () => {
  const path = '/events/an-event?part=one&more=two';
  await fetchEventDescription(path, { useCurl: true });
  expect(execFile).toHaveBeenCalledWith(
    'curl',
    expect.arrayContaining(['--globoff', '--', 'https://www.exploreasheville.com' + path]),
    expect.objectContaining({ timeout: DEFAULT_FETCH_TIMEOUT_MS + 1000 }),
    expect.any(Function)
  );
});
it('rejects off-site descriptions before either transport', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  for (const useCurl of [false, true])
    await fetchEventDescription('https://elsewhere.invalid/page', { useCurl });
  expect(fetch).not.toHaveBeenCalled();
  expect(execFile).not.toHaveBeenCalled();
});
