import type { BrowserContext, Page } from 'patchright';
import { afterEach, expect, it, vi } from 'vitest';
import { FB_CONFIG } from '../config/env';
import { fetchAllEventDetailsInBrowser } from './facebook-browser-graphql';
import {
  FacebookAuthError,
  facebookProfileDir,
  prepareFacebookSession,
  scraperProfileDir,
} from './facebook-profile';

const original = { ...FB_CONFIG };
afterEach(() => {
  Object.assign(FB_CONFIG, original);
  vi.restoreAllMocks();
});

it('never overwrites the interactive profile with legacy cookies', async () => {
  const addCookies = vi.fn();
  const context = { addCookies } as unknown as BrowserContext;
  Object.assign(FB_CONFIG, {
    useBrowserProfile: true,
    cookies: { c_user: 'test', xs: 'test', fr: 'test', datr: 'test', sb: 'test' },
  });
  await prepareFacebookSession(context);
  expect(scraperProfileDir()).toBe(facebookProfileDir);
  expect(addCookies).not.toHaveBeenCalled();

  Object.assign(FB_CONFIG, { useBrowserProfile: false });
  await prepareFacebookSession(context);
  expect(scraperProfileDir()).not.toBe(facebookProfileDir);
  expect(addCookies).toHaveBeenCalledOnce();
});

it.each(['Could not extract tokens', 'Login required for event details'])(
  'stops the detail batch on a session error (%s)',
  async (error) => {
    Object.assign(FB_CONFIG, { useBrowserProfile: true });
    const evaluate = vi.fn().mockResolvedValue({ error });
    const page = { evaluate } as unknown as Page;
    const scrape = fetchAllEventDetailsInBrowser(page, ['event1', 'event2'], { concurrency: 1 });
    await expect(scrape).rejects.toBeInstanceOf(FacebookAuthError);
    await expect(scrape).rejects.toThrow('npm run facebook:login');
    expect(evaluate).toHaveBeenCalledOnce();
  }
);

it('still skips a single unavailable event when another detail page works', async () => {
  const evaluate = vi
    .fn()
    .mockResolvedValueOnce({ title: null })
    .mockResolvedValueOnce({ title: 'An event', eventId: '2' });
  const page = { evaluate } as unknown as Page;
  const events = await fetchAllEventDetailsInBrowser(page, ['1', '2']);
  expect(events.map((e) => e.eventId)).toEqual(['2']);
});
