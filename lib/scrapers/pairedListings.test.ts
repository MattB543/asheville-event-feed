import { it, vi, expect } from 'vitest';
import { pairedListings } from './pairedListings';
import { scrapeUncaEvents } from './unca';
import { fetchWithRetry } from '../utils/retry';
vi.mock('../utils/retry', () => ({ fetchWithRetry: vi.fn() }));

it('distinguishes empty listings from outages and preserves partial data', async () => {
  const failed = () => Promise.reject(new Error('offline'));
  expect(await pairedListings(Promise.resolve([]), Promise.resolve([]))).toEqual([[], []]);
  await expect(pairedListings(failed(), failed())).rejects.toThrow('offline');
  await expect(pairedListings(failed(), Promise.resolve([]))).rejects.toThrow('offline');
  expect(await pairedListings(failed(), () => Promise.resolve([1]))).toEqual([[], [1]]);
  expect(await pairedListings(Promise.resolve([1]), failed())).toEqual([[1], []]);
});
it('reports an unavailable listing to the job runner', async () => {
  vi.mocked(fetchWithRetry).mockRejectedValue(new Error('offline'));
  await expect(scrapeUncaEvents()).rejects.toThrow('offline');
});
