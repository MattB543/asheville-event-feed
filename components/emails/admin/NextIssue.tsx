'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

interface Pick {
  id: string;
  title: string;
}

const button =
  'inline-flex min-h-10 shrink-0 cursor-pointer items-center rounded-lg border border-gray-300 px-3 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800';

/** The next Thursday email: its picks, what was dropped from it, and the email itself. */
export default function NextIssue({
  issue,
  picks,
  dropped,
  canTest,
  preview,
}: {
  issue: string; // YYYY-MM-DD
  picks: Pick[];
  dropped: Pick[];
  canTest: boolean;
  preview: string | null;
}) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const busy = saving || refreshing;

  const post = async (body: Record<string, string>, done: string) => {
    setSaving(true);
    setMessage('');
    try {
      const response = await fetch('/api/admin/emails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = (await response.json()) as { error?: string };
      setMessage(response.ok ? done : (result.error ?? 'That failed'));
      if (response.ok && body.action !== 'test') startRefresh(() => router.refresh());
    } catch {
      setMessage('That didn’t go through');
    } finally {
      setSaving(false);
    }
  };

  const list = (items: Pick[], action: 'drop' | 'restore', label: string, done: string) => (
    <ul className="mt-3 divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white dark:divide-gray-800 dark:border-gray-800 dark:bg-gray-900">
      {items.map(({ id, title }) => (
        <li key={id} className="flex items-center justify-between gap-3 p-3">
          <span className="min-w-0 break-words text-gray-900 dark:text-gray-100">{title}</span>
          <button
            type="button"
            disabled={busy}
            aria-label={`${label}: ${title}`}
            onClick={() => void post({ action, issue, eventId: id }, done)}
            className={button}
          >
            {label}
          </button>
        </li>
      ))}
    </ul>
  );

  const date = new Date(`${issue}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  return (
    <div className="space-y-8">
      <section>
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{date}</h2>
        {picks.length > 0 ? (
          list(picks, 'drop', 'Drop', 'Dropped. The next event took its place.')
        ) : (
          <p className="mt-2 text-gray-600 dark:text-gray-400">
            Fewer than three events qualify so far, so nothing would go out.
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy || !canTest || picks.length === 0}
            onClick={() => void post({ action: 'test' }, 'Sent to your address.')}
            className={button}
          >
            Send me a test
          </button>
          <p role="status" className="text-sm text-gray-600 dark:text-gray-400">
            {message}
          </p>
        </div>
      </section>

      {dropped.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Dropped</h2>
          {list(dropped, 'restore', 'Put back', 'It can be picked again.')}
        </section>
      )}

      {preview && (
        <section>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Preview</h2>
          <iframe
            title="The next Thursday email"
            srcDoc={preview}
            sandbox="allow-popups"
            className="mt-3 h-[70vh] w-full rounded-xl border border-gray-200 bg-white dark:border-gray-800"
          />
        </section>
      )}
    </div>
  );
}
