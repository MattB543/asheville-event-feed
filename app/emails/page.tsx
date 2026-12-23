import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import EmailPicker from '@/components/emails/EmailPicker';
import FooterCredit from '@/components/FooterCredit';
import Header from '@/components/Header';
import { emailOffer } from '@/lib/config/env';
import { getEmailVenues } from '@/lib/db/queries/emailVenues';
import { withoutQueryValues } from '@/lib/posthog/server';
import { SITE_OPEN_GRAPH, SITE_URL } from '@/lib/seo/site';

const pageUrl = `${SITE_URL}/emails`;
const title = 'Asheville Events by Email';
const description =
  'Get an email when a venue, a band or a kind of event you like is added in Asheville. No account, and one tap stops it.';

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: pageUrl },
  openGraph: { ...SITE_OPEN_GRAPH, url: pageUrl, title, description },
};

export default async function EmailsPage() {
  await connection();
  if (!emailOffer().alerts) notFound();

  let venues: string[] = [];
  try {
    venues = await getEmailVenues();
  } catch (error) {
    // Everything but the venue list still works
    console.error('[Emails] Failed to load venues:', withoutQueryValues(error));
  }

  return (
    <main className="min-h-screen flex flex-col bg-gray-50 dark:bg-gray-950">
      <Header />
      <div className="flex-grow w-full max-w-2xl mx-auto px-3 sm:px-6 pt-6 pb-10">
        <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100">
          Asheville events by email
        </h1>
        <p className="mt-2 mb-6 text-gray-600 dark:text-gray-400">
          Pick what you want to hear about. No account, at most one email a day, and none when
          there’s nothing new. Already get these?{' '}
          <Link
            href="/emails/manage"
            className="font-medium text-brand-700 underline dark:text-brand-300"
          >
            Change what you get
          </Link>
        </p>
        <EmailPicker venues={venues} />
      </div>
      <footer className="bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 mt-8 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
        <FooterCredit />
        <p>© {new Date().getFullYear()} AVL GO.</p>
      </footer>
    </main>
  );
}
