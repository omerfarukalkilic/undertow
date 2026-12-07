'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button, LinkButton } from '@/components/button';
import { Notice } from '@/components/notice';
import { SignInPanel } from '@/components/wallet-connect';
import type { FailureKind } from '@/lib/api-client';

// The analyze API is one request, so steps advance on elapsed time; the copy says so.
const STEPS = [
  { at: 0, label: 'Collecting data' },
  { at: 4, label: 'Computing signals' },
  { at: 8, label: 'Agent investigating' },
  { at: 30, label: 'Verifying claims' },
] as const;

/** `compact`: a card for the token page's side column (the market overview stays in view), without the report skeleton. */
export function AnalysisStepper({ compact = false }: { compact?: boolean }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const t0 = performance.now();
    const id = window.setInterval(() => setElapsed(Math.floor((performance.now() - t0) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);
  const current = STEPS.reduce((acc, s, i) => (elapsed >= s.at ? i : acc), 0);
  return (
    <div className={compact ? 'stepper-card space-y-4' : 'space-y-6'}>
      <div>
        {compact ? (
          <h2 className="text-base font-semibold">Analyzing token</h2>
        ) : (
          <h1 className="text-2xl font-bold tracking-tight">Analyzing token</h1>
        )}
        <p className={`mt-1 text-muted ${compact ? 'text-sm' : ''}`}>
          This usually takes 20–40 s. Steps are estimated from elapsed time; the result appears as soon as it is ready.
        </p>
      </div>
      <ol className="space-y-2">
        {STEPS.map((s, i) => {
          const state = i < current ? 'done' : i === current ? 'active' : 'waiting';
          return (
            <li key={s.label} className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className={`size-3 shrink-0 rounded-full border-2 ${
                  state === 'done' ? 'border-accent bg-accent' : state === 'active' ? 'border-accent motion-safe:animate-pulse' : 'border-border'
                }`}
              />
              <span className={state === 'waiting' ? 'text-muted' : state === 'active' ? 'font-semibold' : ''}>{s.label}</span>
              <span className="sr-only">{state === 'done' ? '(done)' : state === 'active' ? '(in progress)' : '(waiting)'}</span>
            </li>
          );
        })}
      </ol>
      <p className="font-mono text-sm text-muted tabular-nums">
        <span role="status" aria-live="polite">
          {STEPS[current].label}…
        </span>{' '}
        <span aria-hidden="true">{elapsed} s</span>
      </p>
      {!compact && <ReportSkeleton />}
    </div>
  );
}

/** Placeholder blocks at the size of the report's first screen (no layout jump when it arrives). */
export function ReportSkeleton() {
  const bar = 'rounded bg-surface';
  return (
    <div aria-hidden="true" className="space-y-4">
      <div className={`${bar} h-8 w-40`} />
      <div className={`${bar} h-4 w-64`} />
      <div className="space-y-2 pt-4">
        <div className={`${bar} h-4 w-full`} />
        <div className={`${bar} h-4 w-11/12`} />
        <div className={`${bar} h-4 w-3/4`} />
      </div>
      <div className="space-y-2 pt-4">
        <div className={`${bar} h-5 w-full`} />
        <div className={`${bar} h-5 w-full`} />
      </div>
    </div>
  );
}

/** One distinct message and next step per failure (controller ruling 1). */
export function AnalysisFailure({ kind, onRetry, onSignedIn }: { kind: FailureKind; onRetry: () => void; onSignedIn: () => void }) {
  const retry = (
    <Button variant="primary" onClick={onRetry}>
      Try again
    </Button>
  );
  const msg: Record<FailureKind, { tone: 'info' | 'warning' | 'error'; title: string; body: ReactNode; actions?: ReactNode }> = {
    unauthorized: {
      tone: 'info',
      title: 'Sign in to run an analysis',
      body: (
        <>
          <p>Each wallet gets 3 free analyses per day. Signing in tells us which wallet to count them against.</p>
          <div className="mt-3 text-foreground">
            <SignInPanel onSignedIn={onSignedIn} />
          </div>
        </>
      ),
    },
    quota: {
      tone: 'warning',
      title: 'You have used all of today’s analyses',
      body: 'Free wallets get 3 analyses per day and Pro wallets 10. The count resets at 00:00 UTC. Reports someone already ran in the last 15 minutes open without using an analysis.',
      actions: (
        <LinkButton href="/pro" variant="primary">
          See Pro
        </LinkButton>
      ),
    },
    rate_limited: {
      tone: 'warning',
      title: 'Too many requests',
      body: 'Wait a minute, then try again.',
      actions: retry,
    },
    in_progress: {
      tone: 'info',
      title: 'An analysis for this token is already running',
      body: 'Try again in a minute; when it finishes, the saved report opens without using an analysis.',
      actions: retry,
    },
    not_found: {
      tone: 'error',
      title: 'Token not found',
      body: 'CoinGecko has no Solana token data for this address. Check that it is a token mint, not a wallet or pool address.',
      actions: <LinkButton href="/">Search again</LinkButton>,
    },
    upstream: {
      tone: 'error',
      title: 'A data source did not respond',
      body: 'CoinGecko or the Solana RPC failed while collecting data. Nothing was charged. Try again in a minute.',
      actions: retry,
    },
    invalid: {
      tone: 'error',
      title: 'This is not a valid Solana address',
      body: 'Paste the token’s mint address, or search by name.',
      actions: <LinkButton href="/">Search</LinkButton>,
    },
    misconfigured: {
      tone: 'error',
      title: 'This deployment is misconfigured',
      body: 'This site is not fully set up yet, so nothing was run and nothing was charged. Try again later.',
    },
    server: {
      tone: 'error',
      title: 'The analysis failed on our side',
      body: 'Nothing was charged. Try again in a moment.',
      actions: retry,
    },
    network: {
      tone: 'error',
      title: 'Could not reach the server',
      body: 'Check your connection, then try again.',
      actions: retry,
    },
  };
  const m = msg[kind];
  return (
    <Notice tone={m.tone} title={m.title} actions={m.actions}>
      {m.body}
    </Notice>
  );
}
