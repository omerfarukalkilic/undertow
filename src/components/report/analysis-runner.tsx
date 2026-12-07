'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Address } from '@/components/address';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { AnalysisFailure, AnalysisStepper, ReportSkeleton } from '@/components/report/analysis-states';
import { ReportView } from '@/components/report/report-view';
import { setSessionHint, useWalletContext } from '@/components/wallet-provider';
import { analyze, readCached, type FailureKind, type SessionInfo } from '@/lib/api-client';
import type { AnalysisResult } from '@/lib/analyze';
import { retryAvailableAt } from '@/lib/report-state';
import { QUOTA_LIMITS } from '@/lib/store/limits';
import { WatchButton } from '@/components/watch-button';

/*
 * Token page flow (ruling 3): on mount only the free, cache-only GET runs. A paid analysis (POST) starts only from a
 * click. The GET does not re-fire once this mint has an outcome, so Activity re-showing the route (back/forward)
 * sends nothing; the POST lives in a click handler, never in an effect.
 */

type Phase =
  | { kind: 'reading' }
  | { kind: 'read_failed'; failure: FailureKind }
  | { kind: 'idle'; signedIn?: boolean }
  | { kind: 'running' }
  | { kind: 'done'; result: AnalysisResult; note?: string }
  | { kind: 'failed'; failure: FailureKind };

type Outcome = Awaited<ReturnType<typeof analyze>>;
// one POST per mint at a time in this tab, shared across remounts
const inflight = new Map<string, Promise<Outcome>>();
function post(mint: string) {
  let p = inflight.get(mint);
  if (!p) {
    p = analyze(mint).finally(() => inflight.delete(mint));
    inflight.set(mint, p);
  }
  return p;
}

/**
 * "Run full analysis" after a cached agent failure. The server serves that failure for 60 s, so the button stays
 * disabled until generatedAt + 60 s (a one-shot timer re-enables it) instead of re-rendering the same notice.
 */
function RetryFullButton({ retryAt, onRun, runNote, note }: { retryAt: number; onRun: () => void; runNote: string; note?: string }) {
  const [ready, setReady] = useState(() => Date.now() >= retryAt);
  useEffect(() => {
    const wait = retryAt - Date.now();
    if (wait <= 0) return;
    const id = window.setTimeout(() => setReady(true), wait);
    return () => window.clearTimeout(id);
  }, [retryAt]);
  return (
    <>
      <Button variant="primary" onClick={onRun} disabled={!ready}>
        Run full analysis
      </Button>
      <span className="text-sm text-muted" role="status">
        {note ?? (ready ? runNote : 'Try again in about a minute.')}
      </span>
    </>
  );
}

const runNote = (info: SessionInfo | null) =>
  `Uses 1 of today’s analyses (${info?.plan === 'pro' ? 'Pro' : 'Free'} ${info?.limit ?? QUOTA_LIMITS.free}/day). Usually takes 20–40 s.`;

/** `overview`: server-rendered market numbers and chart, shown until a report replaces them. */
export function AnalysisRunner({ mint, overview }: { mint: string; overview?: ReactNode }) {
  const [state, setState] = useState<{ mint: string; phase: Phase }>({ mint, phase: { kind: 'reading' } });
  const running = useRef(false);
  const RUN_NOTE = runNote(useWalletContext().info);
  const phase: Phase = state.mint === mint ? state.phase : { kind: 'reading' };

  useEffect(() => {
    if (state.mint === mint && state.phase.kind !== 'reading') return; // already has an outcome: never re-read
    let live = true;
    readCached(mint).then((r) => {
      if (!live) return;
      const next: Phase =
        r.kind === 'ok'
          ? { kind: 'done', result: r.result }
          : r.kind === 'not_cached'
            ? { kind: 'idle' }
            : r.kind === 'misconfigured'
              ? { kind: 'failed', failure: r.kind } // nothing can run on this deployment: say so, no Run button
              : { kind: 'read_failed', failure: r.kind };
      setState({ mint, phase: next });
    });
    return () => {
      live = false;
    };
  }, [mint, state]);

  const start = async () => {
    if (running.current) return; // one POST per click; re-clicks while running are ignored
    running.current = true;
    setState({ mint, phase: { kind: 'running' } });
    const r = await post(mint);
    running.current = false;
    if (r.kind === 'ok') {
      // the server answered with the still-cached agent failure: say so instead of silently showing the same notice
      const stillFailed = r.result.cached && !r.result.report && r.result.reportError === 'ai_unavailable';
      setState({ mint, phase: { kind: 'done', result: r.result, note: stillFailed ? 'The AI agent failed less than a minute ago, so nothing was run or charged.' : undefined } });
    }
    else {
      if (r.kind === 'unauthorized') setSessionHint(null);
      setState({ mint, phase: { kind: 'failed', failure: r.kind } });
    }
  };
  const reread = () => setState({ mint, phase: { kind: 'reading' } });

  // without an overview (no market data slot) the full-page stepper; with one, the stepper takes the side column below
  if (phase.kind === 'running' && !overview) return <AnalysisStepper />;
  if (phase.kind === 'done') {
    const r = phase.result;
    // a cached agent failure can be retried; budget exhaustion keeps its own message (nothing to run until reset)
    const retryAt = r.cached ? retryAvailableAt(r) : null;
    return (
      <ReportView
        result={r}
        ask={{ mint: r.mint }}
        actions={<WatchButton mint={r.mint} />}
        noReportAction={
          retryAt !== null ? <RetryFullButton key={retryAt} retryAt={retryAt} onRun={() => void start()} runNote={RUN_NOTE} note={phase.note} /> : undefined
        }
      />
    );
  }

  return (
    <div className="token-state space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Token analysis</h1>
        <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Address value={mint} label="mint address" />
          {/* watching needs no analysis: the watchlist runs its own code-only checks */}
          <WatchButton mint={mint} />
        </p>
      </div>
      <div className={overview ? 'token-grid' : undefined}>
        {overview && <div className="token-grid-main">{overview}</div>}
        <div className="token-grid-side space-y-4">
          {phase.kind === 'running' && <AnalysisStepper compact />}
          {phase.kind === 'reading' && (
            <>
              <p role="status" className="text-muted">
                Checking for a saved report…
              </p>
              {/* a full report skeleton does not fit the side column; the overview already fills the page */}
              {!overview && <ReportSkeleton />}
            </>
          )}
          {phase.kind === 'idle' && (
            <Notice
              title={phase.signedIn ? 'Signed in. Ready to run the analysis' : 'No saved report for this token yet'}
              actions={
                <>
                  <Button variant="primary" onClick={() => void start()}>
                    Run analysis
                  </Button>
                  <span className="text-sm text-muted">{RUN_NOTE}</span>
                </>
              }
            >
              The analysis collects market and on-chain data, computes the risk level, and has the AI agent investigate. Nothing runs until you
              start it.
            </Notice>
          )}
          {phase.kind === 'read_failed' && (
            <Notice
              tone="error"
              title="Could not check for a saved report"
              actions={
                <>
                  <Button onClick={reread}>Check again</Button>
                  <Button variant="primary" onClick={() => void start()}>
                    Run analysis
                  </Button>
                </>
              }
            >
              {phase.failure === 'rate_limited' ? 'Too many requests. Wait a minute, then check again.' : 'The server did not answer. Check again, or run a new analysis.'}{' '}
              {RUN_NOTE}
            </Notice>
          )}
          {phase.kind === 'failed' && (
            <AnalysisFailure kind={phase.failure} onRetry={() => void start()} onSignedIn={() => setState({ mint, phase: { kind: 'idle', signedIn: true } })} />
          )}
        </div>
      </div>
    </div>
  );
}
