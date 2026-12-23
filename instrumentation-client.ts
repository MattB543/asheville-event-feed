import { startAnalytics } from '@/lib/posthog/browser';

// The links in our emails carry a private token, and PostHog records page addresses. That page
// starts it itself once the token is out of the address (components/emails/ManageEmails.tsx).
const { pathname, search } = window.location;
if (!(/^\/emails\/manage\/?$/.test(pathname) && search)) startAnalytics();
