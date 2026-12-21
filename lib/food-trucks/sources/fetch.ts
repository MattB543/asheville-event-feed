import { fetchEventData } from '@/lib/scrapers/base';
import { fetchWithRetry } from '@/lib/utils/retry';

/** Hosts that hang up on a browser's user agent coming from Node, and answer Node as itself */
const AS_OURSELVES = ['grushscajundinogrill.com'];

/** One request, retried once. */
export function fetchPage(url: string, signal: AbortSignal): Promise<Response> {
  const options: RequestInit = { signal, cache: 'no-store' };
  const retry = { maxRetries: 2, timeoutMs: 20_000 };
  return AS_OURSELVES.includes(new URL(url).hostname)
    ? fetchWithRetry(url, options, retry)
    : fetchEventData(url, options, retry, 'Food trucks');
}

export async function fetchText(url: string, signal: AbortSignal): Promise<string> {
  return (await fetchPage(url, signal)).text();
}
