'use client';

import Link from 'next/link';
import { useEmailOffer } from './EmailOffer';

/** The footer's link to /emails, while sign-ups are open. */
export default function EmailsLink({ className }: { className: string }) {
  if (!useEmailOffer().alerts) return null;
  return (
    <p className="mb-2">
      <Link href="/emails" className={className}>
        Get new events by email
      </Link>
    </p>
  );
}
