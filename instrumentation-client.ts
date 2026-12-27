import posthog from 'posthog-js';

// Not on the page the links in our emails open: its address carries a private token, which PostHog's
// recorder could still read after the page has taken it out.
const isPrivate = window.location.pathname.startsWith('/emails/manage');

// Local setups have no key; skip analytics rather than log an error on every page
if (process.env.NEXT_PUBLIC_POSTHOG_KEY && !isPrivate) {
  posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY, {
    // Direct requests keep the site's session cookies out of analytics traffic.
    api_host: 'https://us.i.posthog.com',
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
