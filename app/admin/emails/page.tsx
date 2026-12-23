/**
 * The next Thursday email for the admins: what is in it, dropping a pick, and a test to yourself.
 */

import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import AdminNav from '@/components/admin/AdminNav';
import NextIssue from '@/components/emails/admin/NextIssue';
import Header from '@/components/Header';
import { emailOffer } from '@/lib/config/env';
import { nextIssueDate } from '@/lib/emails/picks';
import { digestEmail } from '@/lib/emails/templates';
import { loadThursdayIssue } from '@/lib/emails/thursday';
import { createClient } from '@/lib/supabase/server';
import { isAdmin } from '@/lib/utils/admin';

export const metadata: Metadata = {
  title: 'Emails',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function AdminEmailsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!isAdmin(user?.id)) redirect('/');

  const issue = nextIssueDate();
  const { picks, dropped } = await loadThursdayIssue(issue);
  const offer = emailOffer();

  return (
    <main className="min-h-screen flex flex-col bg-gray-50 dark:bg-gray-950">
      <Header />
      <div className="flex-grow w-full max-w-4xl mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-8">
        <AdminNav current="/admin/emails" />
        <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
          {offer.thursday
            ? 'The Thursday email goes out by itself at 11:30 UTC (early morning in Asheville). The picks can still change until then, as events and rankings do.'
            : offer.alerts
              ? 'The Thursday email is off and nobody is offered it. Set THURSDAY_EMAIL_ENABLED=true to turn it on. This is what the next one would be.'
              : 'All alert emails are off until POSTMARK_BROADCAST_STREAM is set. This is what the next Thursday email would be.'}
        </p>
        <NextIssue
          issue={issue}
          picks={picks.map(({ event }) => ({ id: event.id, title: event.title }))}
          dropped={dropped}
          canTest={offer.alerts}
          preview={
            picks.length > 0
              ? digestEmail({ thursday: picks, sections: [], top30: [] }, 'preview').htmlBody
              : null
          }
        />
      </div>
    </main>
  );
}
