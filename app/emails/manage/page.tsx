import type { Metadata } from 'next';
import { connection } from 'next/server';
import ManageEmails from '@/components/emails/ManageEmails';
import FooterCredit from '@/components/FooterCredit';
import Header from '@/components/Header';
import { emailOffer } from '@/lib/config/env';

export const metadata: Metadata = {
  title: 'Your emails',
  robots: { index: false, follow: false },
  // The address of this page has a private token in it until the page has read it. PostHog never
  // starts here either (instrumentation-client.ts)
  referrer: 'no-referrer',
};

/** Works with sign-ups closed too: people can always change or stop what they already get. */
export default async function ManageEmailsPage() {
  await connection();
  return (
    <main className="min-h-screen flex flex-col bg-gray-50 dark:bg-gray-950">
      <Header />
      <div className="flex-grow w-full max-w-2xl mx-auto px-3 sm:px-6 pt-6 pb-10">
        <h1 className="mb-4 text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100">
          Your emails
        </h1>
        <noscript>
          <p className="mb-4 text-gray-900 dark:text-gray-100">
            This page needs JavaScript. To stop the emails without it, use your mail app’s own
            Unsubscribe button.
          </p>
        </noscript>
        {/* PostHog can be running when they come from another page: it records none of this */}
        <div className="ph-no-capture">
          <ManageEmails canAdd={emailOffer().alerts} />
        </div>
      </div>
      <footer className="bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 mt-8 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
        <FooterCredit />
        <p>© {new Date().getFullYear()} AVL GO.</p>
      </footer>
    </main>
  );
}
