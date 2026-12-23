'use client';

import { useEffect, useId, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Loader2, MailCheck } from 'lucide-react';
import posthog from 'posthog-js';
import { useAuth } from '@/components/AuthProvider';
import {
  describeRequest,
  type AlertFrequency,
  type AlertRequest,
  type SignupPlace,
} from '@/lib/emails/filters';
import { readIdentity } from './emailIdentity';
import FrequencySelect from './FrequencySelect';

type Step = 'form' | 'sending' | 'check-email' | 'added';

/**
 * The one email sign-up box: what they'll get in words, how often, and their address. No account.
 * Used on the feed, on event pages, on /emails and behind the Top 30 bell.
 */
export default function EmailSignup({
  requests,
  place,
  autoFocus = false,
}: {
  requests: AlertRequest[];
  place: SignupPlace;
  /** For a box that opened on a tap */
  autoFocus?: boolean;
}) {
  const { user } = useAuth();
  const [typed, setTyped] = useState<string | null>(null);
  const [remembered, setRemembered] = useState('');
  const [frequencies, setFrequencies] = useState<Record<string, AlertFrequency>>({});
  const [step, setStep] = useState<Step>('form');
  const [error, setError] = useState<string | null>(null);
  const [website, setWebsite] = useState('');
  const id = useId();

  // Read again when they sign in or out: signing out forgets it
  useEffect(() => setRemembered(readIdentity()?.email ?? ''), [user]);
  // Their account's address, or the one last confirmed here, until they type another
  const email = typed ?? (user?.email || remembered);

  const alerts = requests.map((request) => {
    const label = describeRequest(request);
    return { ...request, label, frequency: frequencies[label] ?? request.frequency };
  });
  // Asking for something else after signing up starts over
  const asked = alerts.map((alert) => alert.label).join('\n');
  useEffect(() => {
    setStep('form');
    setError(null);
  }, [asked]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (step === 'sending' || alerts.length === 0) return;
    setStep('sending');
    setError(null);
    const identity = readIdentity();
    const isRemembered = identity?.email === email.trim().toLowerCase();
    try {
      const response = await fetch('/api/emails/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          place,
          website,
          token: isRemembered ? identity?.token : undefined,
          alerts: alerts.map(({ kind, filters, frequency }) => ({ kind, filters, frequency })),
        }),
      });
      const body = (await response.json()) as { result?: Step; error?: string };
      if (!response.ok) throw new Error(body.error);
      // Which box and which kinds, never the address or the words
      posthog.capture('email_signup', { place, kinds: alerts.map((alert) => alert.kind) });
      setStep(body.result === 'added' ? 'added' : 'check-email');
    } catch (failure) {
      const message = failure instanceof TypeError ? '' : (failure as Error).message;
      setError(message || 'That didn’t go through. Please try again.');
      setStep('form');
    }
  };

  if (step === 'check-email' || step === 'added') {
    return (
      // ph-no-capture: PostHog never records an address, typed or shown
      <div role="status" className="ph-no-capture flex gap-3 text-gray-900 dark:text-gray-100">
        <MailCheck
          aria-hidden="true"
          className="mt-0.5 h-5 w-5 shrink-0 text-brand-600 dark:text-brand-400"
        />
        <div className="min-w-0 text-sm">
          <p className="text-base font-semibold">
            {step === 'added' ? 'Done, that’s on' : 'Check your email'}
          </p>
          <p className="mt-1 text-gray-600 dark:text-gray-400">
            {step === 'added' ? (
              <>
                We’ll write to <span className="break-all">{email}</span>.{' '}
                <Link
                  href="/emails/manage"
                  className="font-medium text-brand-700 underline dark:text-brand-300"
                >
                  See everything you get
                </Link>
              </>
            ) : (
              <>
                We sent a link to <span className="break-all">{email}</span>. Tap it and you’re
                done. If it isn’t there in a few minutes, look in spam.
              </>
            )}
          </p>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="ph-no-capture space-y-3">
      <ul className="space-y-3">
        {alerts.map(({ kind, label, frequency }) => (
          <li key={label} className="space-y-1.5">
            <p className="font-medium break-words text-gray-900 dark:text-gray-100">{label}</p>
            {kind === 'search' ? (
              <FrequencySelect
                value={frequency}
                label={label}
                onChange={(next) => setFrequencies((current) => ({ ...current, [label]: next }))}
              />
            ) : (
              <p className="text-sm text-gray-600 dark:text-gray-400">Every Thursday morning</p>
            )}
          </li>
        ))}
      </ul>

      {/* Off screen and out of the tab order: only a bot fills it in */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor={`${id}-website`}>Website</label>
        <input
          id={`${id}-website`}
          name="website"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(event) => setWebsite(event.target.value)}
        />
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor={`${id}-email`} className="sr-only">
          Your email address
        </label>
        <input
          id={`${id}-email`}
          type="email"
          name="email"
          required
          autoComplete="email"
          inputMode="email"
          placeholder="you@example.com"
          autoFocus={autoFocus}
          value={email}
          onChange={(event) => setTyped(event.target.value)}
          aria-describedby={error ? `${id}-error` : `${id}-note`}
          className="h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-900 outline-none placeholder:text-gray-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500 sm:w-auto sm:flex-1 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:placeholder:text-gray-500"
        />
        <button
          type="submit"
          disabled={step === 'sending' || alerts.length === 0}
          className="inline-flex h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg bg-brand-600 px-5 font-medium text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {step === 'sending' && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />}
          Email me
        </button>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : (
        <p id={`${id}-note`} className="text-xs text-gray-500 dark:text-gray-400">
          No account needed. At most one email a day, and one tap stops it.
        </p>
      )}
    </form>
  );
}
