'use client';

import { useEffect, useRef, useState } from 'react';
import { Address } from '@/components/address';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { AnalysisFailure, AnalysisStepper, ReportSkeleton } from '@/components/report/analysis-states';
import { ReportView } from '@/components/report/report-view';
import { setSessionHint, useWalletContext } from '@/components/wallet-provider';
import { analyze, readCached, type FailureKind, type SessionInfo } from '@/lib/api-client';
import type { AnalysisResult } from '@/lib/analyze';
import { QUOTA_LIMITS } from '@/lib/store/limits';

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
  | { kind: 'done'; result: AnalysisResult }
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

const runNote = (info: SessionInfo | null) =>
  `Uses 1 of today’s analyses (${info?.plan === 'pro' ? 'Pro' : 'Free'} ${info?.limit ?? QUOTA_LIMITS.free}/day). Usually takes 20–40 s.`;

export function AnalysisRunner({ mint }: { mint: string }) {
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
    if (r.kind === 'ok') setState({ mint, phase: { kind: 'done', result: r.result } });
    else {
      if (r.kind === 'unauthorized') setSessionHint(null);
      setState({ mint, phase: { kind: 'failed', failure: r.kind } });
    }
  };
  const reread = () => setState({ mint, phase: { kind: 'reading' } });

  if (phase.kind === 'running') return <AnalysisStepper />;
  if (phase.kind === 'done') {
    const r = phase.result;
    // a cached agent failure can be retried; budget exhaustion keeps its own message (nothing to run until reset)
    const canRetryFull = !r.report && r.reportError === 'ai_unavailable' && r.cached;
    return (
      <ReportView
        result={r}
        noReportAction={
          canRetryFull ? (
            <>
              <Button variant="primary" onClick={() => void start()}>
                Run full analysis
              </Button>
              <span className="text-sm text-muted">{RUN_NOTE}</span>
            </>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Token analysis</h1>
        <p className="mt-1">
          <Address value={mint} label="mint address" />
        </p>
      </div>
      {phase.kind === 'reading' && (
        <>
          <p role="status" className="text-muted">
            Checking for a saved report…
          </p>
          <ReportSkeleton />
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
  );
}
