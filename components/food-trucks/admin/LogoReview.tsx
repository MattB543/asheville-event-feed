'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, X } from 'lucide-react';

export interface LogoForReview {
  id: string;
  name: string;
  live: boolean;
  url: string;
  bg: string;
  /** What approving would replace: the live logo, or the truck's food emoji */
  current: { url: string; bg: string; logo: boolean } | null;
  page: string | null;
  site: string;
}

const QUIET =
  'cursor-pointer rounded-md px-2.5 py-1 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50';

/** Waiting logos as rows, now beside new (click for them large); the live ones as a grid */
export default function LogoReview({ logos }: { logos: LogoForReview[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [compare, setCompare] = useState<LogoForReview | null>(null);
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
  const source = (logo: LogoForReview) =>
    logo.page && (
      <a
        href={logo.page}
        target="_blank"
        rel="noopener noreferrer"
        className="text-sm text-gray-600 underline decoration-gray-400/60 underline-offset-2 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100"
      >
        From {logo.site}
      </a>
    );

  return (
    <div className="mt-6 grid gap-10">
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
          <ul className="mt-3 grid gap-3">
            {waiting.map((logo) => (
              <li
                key={logo.id}
                className="flex flex-wrap items-center gap-4 rounded-xl border border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900"
              >
                <button
                  type="button"
                  onClick={() => setCompare(logo)}
                  aria-label={`Compare ${logo.name}'s logos`}
                  className="flex cursor-zoom-in items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  {logo.current && <Tile label="Now" {...logo.current} />}
                  <ArrowRight size={18} aria-hidden="true" className="text-gray-400" />
                  <Tile label="New" url={logo.url} bg={logo.bg} logo />
                </button>
                <div className="grid min-w-40 flex-1 gap-1">
                  <p className="font-semibold text-gray-900 dark:text-gray-100">{logo.name}</p>
                  {source(logo)}
                </div>
                <div className="flex gap-1">
                  <button
                    type="button"
                    disabled={busy === logo.id}
                    onClick={() => void review(logo.id, true)}
                    className={`${QUIET} text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40`}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={busy === logo.id}
                    onClick={() => void review(logo.id, false)}
                    className={`${QUIET} text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800`}
                  >
                    Reject
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          Live ({live.length})
        </h2>
        <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {live.map((logo) => (
            <li
              key={logo.id}
              className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900"
            >
              <div className="grid h-36 place-items-center" style={{ background: logo.bg }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a stored logo */}
                <img
                  src={logo.url}
                  alt=""
                  width={136}
                  height={136}
                  loading="lazy"
                  className="size-34 object-contain"
                />
              </div>
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <p className="truncate text-sm font-medium text-gray-900 dark:text-gray-100">
                  {logo.name}
                </p>
                <button
                  type="button"
                  disabled={busy === logo.id}
                  onClick={() => void review(logo.id, false)}
                  className="shrink-0 cursor-pointer text-xs text-gray-500 hover:text-red-700 hover:underline disabled:cursor-not-allowed dark:text-gray-400 dark:hover:text-red-400"
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      </section>
      {compare && <Compare logo={compare} onClose={() => setCompare(null)} />}
    </div>
  );
}

/** The truck's picture now and the new logo, large */
function Compare({ logo, onClose }: { logo: LogoForReview; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={`${logo.name}'s logos`}
      onClose={onClose}
      // A click on the backdrop lands on the dialog itself
      onClick={(event) => event.target === ref.current && ref.current.close()}
      className="m-auto max-w-[calc(100%-2rem)] rounded-2xl bg-white p-5 backdrop:bg-black/60 dark:bg-gray-900"
    >
      <div className="flex items-start justify-between gap-4">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{logo.name}</h2>
        <button
          type="button"
          onClick={() => ref.current?.close()}
          aria-label="Close"
          className="grid size-8 cursor-pointer place-items-center rounded-full text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-4">
        {logo.current && <Tile label="Now" {...logo.current} large />}
        <ArrowRight size={22} aria-hidden="true" className="text-gray-400" />
        <Tile label="New" url={logo.url} bg={logo.bg} logo large />
      </div>
    </dialog>
  );
}

function Tile({
  label,
  url,
  bg,
  logo,
  large = false,
}: {
  label?: string;
  url: string;
  bg: string;
  logo: boolean;
  large?: boolean;
}) {
  const box = large ? 'size-64' : 'size-32';
  return (
    <div className="grid justify-items-center gap-1">
      <div
        className={`grid ${box} shrink-0 place-items-center overflow-hidden rounded-lg`}
        style={{ background: bg }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a stored logo or a small emoji */}
        <img
          src={url}
          alt=""
          width={256}
          height={256}
          className={logo ? `${box} object-contain` : large ? 'size-28' : 'size-14'}
        />
      </div>
      {label && <span className="text-xs text-gray-500 dark:text-gray-400">{label}</span>}
    </div>
  );
}
