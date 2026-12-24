'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import type { AlertFrequency } from '@/lib/emails/filters';
import type { ManageView } from '@/lib/emails/subscribers';
import { readIdentity, saveIdentity } from './emailIdentity';
import FrequencySelect from './FrequencySelect';

type Action =
  | { action: 'view' | 'stop' | 'resume' | 'delete' }
  | { action: 'confirm'; until: number }
  | { action: 'remove'; alertId: string }
  | { action: 'frequency'; alertId: string; frequency: AlertFrequency };

type State = 'loading' | 'ready' | 'failed' | 'no-link' | 'deleted' | 'forgotten';

const primary =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-lg bg-brand-600 px-5 py-2 font-medium text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60';
const plain =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800';
const STARTED = 'You’re all set. We’ll write when there’s something new.';
const STOPPED =
  'These emails have stopped. If you also set up emails in an AVL GO profile, turn those off there.';
const BLOCKED =
  'They’re on, but our mail service won’t deliver to your address, so nothing may arrive. Write to hello@avlgo.com and we’ll look into it.';
const muted = 'text-sm text-gray-600 dark:text-gray-400';

/**
 * Everything one address gets, opened by the private link in any of our emails, or by this browser
 * remembering it. The confirm and unsubscribe links land here too. Opening one only shows what it's
 * about, with a button that does it: mail scanners open links, and some run the page.
 */
export default function ManageEmails({ canAdd }: { canAdd: boolean }) {
  const token = useRef<string | null>(null);
  /** What the link they opened is for, until they press its button */
  const [asked, setAsked] = useState<Action | null>(null);
  const [state, setState] = useState<State>('loading');
  const [view, setView] = useState<ManageView | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);

  /** Whether it went through, and if Postmark still refuses the address. */
  const run = useCallback(async (change: Action): Promise<'ok' | 'blocked' | 'failed'> => {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/emails/manage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token.current, ...change }),
      });
      const body = (await response.json()) as { view?: ManageView | null; blocked?: boolean };
      if (!response.ok || body.view === undefined) return 'failed';
      setView(body.view);
      if (body.view?.status === 'confirmed' && token.current) {
        saveIdentity({ email: body.view.email, token: token.current });
      }
      if (!body.view) saveIdentity(null);
      setState(change.action === 'delete' ? 'deleted' : body.view ? 'ready' : 'no-link');
      return body.blocked ? 'blocked' : 'ok';
    } catch {
      return 'failed';
    } finally {
      setBusy(false);
    }
  }, []);

  const open = useCallback(async () => {
    setState('loading');
    if ((await run({ action: 'view' })) === 'failed') setState('failed');
  }, [run]);

  useEffect(() => {
    // Once: the token is gone from the address after this
    if (token.current) return;
    const params = new URLSearchParams(window.location.search);
    const linked = params.get('t');
    token.current = linked ?? readIdentity()?.token ?? null;
    if (linked && params.has('confirm')) {
      setAsked({ action: 'confirm', until: Number(params.get('confirm')) });
    } else if (linked && params.has('stop')) setAsked({ action: 'stop' });
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
    if (token.current) void open();
    else setState('no-link');
  }, [open]);

  const change = async (next: Action, done: string) => {
    setNote('');
    const outcome = await run(next);
    if (outcome === 'failed') {
      setError('That didn’t go through. Please try again.');
      return;
    }
    setAsked(null);
    setNote(outcome === 'blocked' ? BLOCKED : done);
  };

  const forget = () => {
    saveIdentity(null);
    token.current = null;
    setView(null);
    setState('forgotten');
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
    return (
      <div role="alert" className="space-y-4">
        <p className="text-gray-900 dark:text-gray-100">That didn’t go through.</p>
        <button type="button" onClick={() => void open()} className={primary}>
          Try again
        </button>
      </div>
    );
  }
  if (state === 'deleted') {
    return (
      <p role="status" className="text-gray-900 dark:text-gray-100">
        Your address and your alerts are deleted. Emails set up in an AVL GO profile are separate.
      </p>
    );
  }
  if (state === 'forgotten') {
    return (
      <p role="status" className="text-gray-900 dark:text-gray-100">
        This device has forgotten your address. Your emails still come, and the link at the bottom
        of any of them opens this page again.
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
  const forWhom = (
    <p className={muted}>
      For <span className="font-medium break-all">{view.email}</span>
    </p>
  );
  const problem = error && (
    <p role="alert" className="text-sm text-red-700 dark:text-red-300">
      {error}
    </p>
  );

  // What the link's button would start or stop. Nothing when that has been done already
  const listed =
    asked?.action === 'confirm'
      ? waiting.filter((alert) => alert.askedAt <= asked.until)
      : asked?.action === 'stop' && !stopped
        ? on
        : [];
  if (asked && listed.length > 0) {
    const starting = asked.action === 'confirm';
    return (
      <div className="space-y-4">
        {forWhom}
        <h2 className="font-semibold text-gray-900 dark:text-gray-100">
          {starting ? 'Start these emails?' : 'Stop these emails?'}
        </h2>
        <ul className="list-disc space-y-1 pl-5 text-gray-800 dark:text-gray-200">
          {listed.map((alert) => (
            <li key={alert.id} className="break-words">
              {alert.label}
            </li>
          ))}
        </ul>
        <button
          type="button"
          disabled={busy}
          onClick={() => void change(asked, starting ? STARTED : STOPPED)}
          className={primary}
        >
          {starting ? 'Confirm' : 'Stop these emails'}
        </button>
        {problem}
        {starting && (
          <p className={muted}>Didn’t ask for this? Close this page and they won’t start.</p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {forWhom}

      <div role="status" className="empty:hidden">
        {note && (
          <p className="rounded-lg bg-brand-50 px-4 py-3 font-medium text-brand-900 dark:bg-brand-950/50 dark:text-brand-100">
            {note}
          </p>
        )}
      </div>
      {problem}

      {waiting.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30">
          <h2 className="font-semibold text-gray-900 dark:text-gray-100">Not on yet</h2>
          <ul className="mt-2 space-y-2 text-gray-800 dark:text-gray-200">
            {waiting.map((alert) => (
              <li key={alert.id} className="flex items-start justify-between gap-3">
                <span className="min-w-0 pt-2 break-words">{alert.label}</span>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Remove: ${alert.label}`}
                  onClick={() => void change({ action: 'remove', alertId: alert.id }, 'Removed.')}
                  className={`${plain} shrink-0`}
                >
                  Remove
                </button>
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
          <button type="button" disabled={busy} onClick={forget} className={plain}>
            Forget this device
          </button>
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
