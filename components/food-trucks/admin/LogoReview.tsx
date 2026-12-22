'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { buttonClass, buttonTones } from '@/components/camps/admin/useCampAdminAction';

export interface LogoForReview {
  id: string;
  name: string;
  live: boolean;
  url: string;
  bg: string;
  /** The live logo approving this one would replace */
  current: { url: string; bg: string } | null;
  page: string | null;
  site: string;
}

/** Waiting logos with Approve and Reject, then the live ones with Remove */
export default function LogoReview({ logos }: { logos: LogoForReview[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const review = async (id: string, approve: boolean) => {
    setBusy(id);
    setError(null);
    try {
      const response = await fetch('/api/admin/food-truck-logos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, approve }),
      });
      if (!response.ok) {
        const { error: message } = (await response.json().catch(() => ({}))) as { error?: string };
        setError(message ?? "That didn't save. Try again.");
        return;
      }
      startTransition(() => router.refresh());
    } finally {
      setBusy(null);
    }
  };

  const waiting = logos.filter((logo) => !logo.live);
  const live = logos.filter((logo) => logo.live);
  const grid = (items: LogoForReview[], actions: (logo: LogoForReview) => React.ReactNode) => (
    <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
      {items.map((logo) => (
        <li
          key={logo.id}
          className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900"
        >
          <div className="flex">
            {logo.current && <Tile label="Now" {...logo.current} />}
            <Tile label={logo.current ? 'New' : null} url={logo.url} bg={logo.bg} />
          </div>
          <div className="grid gap-2 p-3">
            <p className="font-semibold text-gray-900 dark:text-gray-100">{logo.name}</p>
            {logo.page && (
              <a
                href={logo.page}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm font-medium text-brand-700 underline dark:text-brand-300"
              >
                From {logo.site}
              </a>
            )}
            <div className="flex flex-wrap gap-2">{actions(logo)}</div>
          </div>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="mt-6 grid gap-8">
      {error && (
        <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      <section>
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          Waiting ({waiting.length})
        </h2>
        {waiting.length === 0 ? (
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">Nothing to review.</p>
        ) : (
          grid(waiting, (logo) => (
            <>
              <button
                type="button"
                disabled={busy === logo.id}
                onClick={() => void review(logo.id, true)}
                className={`${buttonClass} ${buttonTones.primary}`}
              >
                Approve
              </button>
              <button
                type="button"
                disabled={busy === logo.id}
                onClick={() => void review(logo.id, false)}
                className={`${buttonClass} ${buttonTones.danger}`}
              >
                Reject
              </button>
            </>
          ))
        )}
      </section>
      <section>
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          Live ({live.length})
        </h2>
        {grid(live, (logo) => (
          <button
            type="button"
            disabled={busy === logo.id}
            onClick={() => void review(logo.id, false)}
            className={`${buttonClass} ${buttonTones.danger}`}
          >
            Remove
          </button>
        ))}
      </section>
    </div>
  );
}

function Tile({ label, url, bg }: { label: string | null; url: string; bg: string }) {
  return (
    <div className="relative grid h-36 flex-1 place-items-center" style={{ background: bg }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a stored logo */}
      <img src={url} alt="" width={128} height={128} className="max-h-32 w-auto max-w-full" />
      {label && (
        <span className="absolute top-1.5 left-1.5 rounded-full bg-white/90 px-2 py-0.5 text-xs font-semibold text-gray-900">
          {label}
        </span>
      )}
    </div>
  );
}
