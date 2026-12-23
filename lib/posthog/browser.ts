import posthog from 'posthog-js';

let started = false;

/** Start PostHog in the browser. Does nothing the second time, or without a key (local setups). */
export function startAnalytics(): void {
  if (started || !process.env.NEXT_PUBLIC_POSTHOG_KEY) return;
  started = true;
  posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY, {
    api_host: '/avl-data',
    ui_host: 'https://us.posthog.com',
    person_profiles: 'identified_only',
    // Clicks between our own pages too; `true` counts only full page loads. Opening an event's
    // preview changes the address, so it counts as a view of that event.
    capture_pageview: 'history_change',
    capture_pageleave: true,
    // Uncaught browser errors and unhandled promise rejections, for PostHog
    // error tracking. Set here so it doesn't depend on the project's toggle.
    capture_exceptions: true,
  });
}
