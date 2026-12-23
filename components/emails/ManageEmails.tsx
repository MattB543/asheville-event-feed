'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import type { AlertFrequency } from '@/lib/emails/filters';
import type { ManageView } from '@/lib/emails/subscribers';
import { startAnalytics } from '@/lib/posthog/browser';
import { readIdentity, saveIdentity } from './emailIdentity';
import FrequencySelect from './FrequencySelect';

type Action =
  | { action: 'view' | 'stop' | 'resume' | 'delete' }
  | { action: 'confirm'; until: number }
  | { action: 'remove'; alertId: string }
  | { action: 'frequency'; alertId: string; frequency: AlertFrequency };

type State = 'loading' | 'ready' | 'failed' | 'no-link' | 'deleted';

const primary =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-lg bg-brand-600 px-5 py-2 font-medium text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60';
const plain =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800';
const STARTED = 'You’re all set. We’ll write when there’s something new.';
const STOPPED = 'You’re unsubscribed. We won’t email you again.';
const muted = 'text-sm text-gray-600 dark:text-gray-400';

/**
 * Everything one address gets, opened by the private link in any of our emails, or by this browser
 * remembering it. The confirm and unsubscribe links land here too and act by POST once the page
 * runs, so a mail scanner that only fetches links confirms and stops nothing.
 */
export default function ManageEmails({ canAdd }: { canAdd: boolean }) {
  const token = useRef<string | null>(null);
  const opened = useRef<Action>({ action: 'view' });
  const [state, setState] = useState<State>('loading');
  const [view, setView] = useState<ManageView | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);

  /** What they get after the change; undefined when it didn't go through. */
  const run = useCallback(async (change: Action): Promise<ManageView | null | undefined> => {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/emails/manage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token.current, ...change }),
      });
      const body = (await response.json()) as { view?: ManageView | null };
      if (!response.ok || body.view === undefined) return undefined;
      setView(body.view);
      if (body.view?.status === 'confirmed' && token.current) {
        saveIdentity({ email: body.view.email, token: token.current });
      }
      if (!body.view) saveIdentity(null);
      setState(change.action === 'delete' ? 'deleted' : body.view ? 'ready' : 'no-link');
      return body.view;
    } catch {
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);

  const open = useCallback(async () => {
    setState('loading');
    const { action } = opened.current;
    const now = await run(opened.current);
    if (now === undefined) setState('failed');
    // An old link may have had nothing left to turn on
    else if (action === 'confirm' && now?.status === 'confirmed') setNote(STARTED);
    else if (action === 'stop') setNote(STOPPED);
  }, [run]);

  useEffect(() => {
    // Once: the token is gone from the address after this
    if (token.current) return;
    const params = new URLSearchParams(window.location.search);
    const linked = params.get('t');
    token.current = linked ?? readIdentity()?.token ?? null;
    // Only a whole link from one of their emails acts by itself, never a remembered address
    if (linked && params.has('confirm')) {
      opened.current = { action: 'confirm', until: Number(params.get('confirm')) };
    } else if (linked && params.has('stop')) opened.current = { action: 'stop' };
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
    startAnalytics();
    if (token.current) void open();
    else setState('no-link');
  }, [open]);

  const change = async (next: Action, done: string) => {
    setNote('');
    if ((await run(next)) !== undefined) setNote(done);
    else setError('That didn’t go through. Please try again.');
  };

  if (state === 'loading') {
    return (
      <p role="status" className={`flex items-center gap-2 ${muted}`}>
        <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
        One moment
      </p>
    );
  }
  if (state === 'failed') {
    const { action } = opened.current;
    return (
      <div role="alert" className="space-y-4">
        <p className="text-gray-900 dark:text-gray-100">That didn’t go through.</p>
        <button type="button" onClick={() => void open()} className={primary}>
          {action === 'confirm'
            ? 'Start my emails'
            : action === 'stop'
              ? 'Unsubscribe'
              : 'Try again'}
        </button>
      </div>
    );
  }
  if (state === 'deleted') {
    return (
      <p role="status" className="text-gray-900 dark:text-gray-100">
        Your address and your alerts are deleted. Nothing is left to unsubscribe from.
      </p>
    );
  }
  if (state === 'no-link' || !view) {
    return (
      <div className="space-y-3">
        <p className="text-gray-900 dark:text-gray-100">
          We can’t tell which emails are yours from here.
        </p>
        <p className={muted}>
          Open “Change what I get” at the bottom of any AVL GO alert email.
          {canAdd && (
            <>
              {' '}
              Not signed up yet?{' '}
              <Link
                href="/emails"
                className="font-medium text-brand-700 underline dark:text-brand-300"
              >
                Pick your emails
              </Link>
            </>
          )}
        </p>
      </div>
    );
  }

  const stopped = view.status === 'unsubscribed' || view.status === 'bounced';
  const waiting = view.alerts.filter((alert) => alert.waiting);
  const on = view.alerts.filter((alert) => !alert.waiting);

  return (
    <div className="space-y-6">
      <p className={muted}>
        For <span className="font-medium break-all">{view.email}</span>
      </p>

      <div role="status" className="empty:hidden">
        {note && (
          <p className="rounded-lg bg-brand-50 px-4 py-3 font-medium text-brand-900 dark:bg-brand-950/50 dark:text-brand-100">
            {note}
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      )}

      {waiting.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30">
          <h2 className="font-semibold text-gray-900 dark:text-gray-100">Not on yet</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-gray-800 dark:text-gray-200">
            {waiting.map((alert) => (
              <li key={alert.id} className="break-words">
                {alert.label}
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void change(
                { action: 'confirm', until: Math.max(...waiting.map((alert) => alert.askedAt)) },
                STARTED
              )
            }
            className={`mt-4 ${primary}`}
          >
            Start these emails
          </button>
        </section>
      )}

      {stopped ? (
        <section className="space-y-3">
          <p className="text-gray-900 dark:text-gray-100">
            {view.status === 'bounced'
              ? 'Our emails to you came back, so we stopped sending them.'
              : 'You get no alerts from us right now.'}
          </p>
          {on.length > 0 && (
            <>
              <p className={muted}>This is what you had:</p>
              <ul className="list-disc space-y-1 pl-5 text-gray-800 dark:text-gray-200">
                {on.map((alert) => (
                  <li key={alert.id} className="break-words">
                    {alert.label}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                disabled={busy}
                onClick={() => void change({ action: 'resume' }, 'Your emails are back on.')}
                className={plain}
              >
                Turn them back on
              </button>
            </>
          )}
        </section>
      ) : (
        <section>
          <h2 className="font-semibold text-gray-900 dark:text-gray-100">What you get</h2>
          {on.length === 0 ? (
            <p className={`mt-2 ${muted}`}>Nothing at the moment.</p>
          ) : (
            <ul className="mt-3 divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white dark:divide-gray-800 dark:border-gray-800 dark:bg-gray-900">
              {on.map((alert) => (
                <li key={alert.id} className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 pt-2 font-medium break-words text-gray-900 dark:text-gray-100">
                      {alert.label}
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Remove: ${alert.label}`}
                      onClick={() =>
                        void change({ action: 'remove', alertId: alert.id }, 'Removed.')
                      }
                      className={`${plain} shrink-0`}
                    >
                      Remove
                    </button>
                  </div>
                  {alert.kind === 'search' ? (
                    <FrequencySelect
                      value={alert.frequency}
                      label={alert.label}
                      disabled={busy}
                      onChange={(frequency) =>
                        void change({ action: 'frequency', alertId: alert.id, frequency }, 'Saved.')
                      }
                    />
                  ) : (
                    <p className={muted}>Every Thursday morning</p>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canAdd && (
            <Link
              href="/emails"
              className="mt-4 inline-block font-medium text-brand-700 underline dark:text-brand-300"
            >
              Add another
            </Link>
          )}
        </section>
      )}

      <section className="space-y-3 border-t border-gray-200 pt-6 dark:border-gray-800">
        <div className="flex flex-wrap gap-2">
          {!stopped && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void change({ action: 'stop' }, STOPPED)}
              className={plain}
            >
              Unsubscribe from all of it
            </button>
          )}
          {!deleting && (
            <button type="button" onClick={() => setDeleting(true)} className={plain}>
              Delete my address
            </button>
          )}
        </div>
        {deleting && (
          <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
            <p className="text-gray-900 dark:text-gray-100">
              This erases your address and all your alerts for good.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void change({ action: 'delete' }, '')}
                className="inline-flex min-h-11 cursor-pointer items-center rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-800 disabled:opacity-60"
              >
                Delete it
              </button>
              <button type="button" onClick={() => setDeleting(false)} className={plain}>
                Keep it
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
