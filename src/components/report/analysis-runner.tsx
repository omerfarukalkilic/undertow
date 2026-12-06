'use client';

import { useEffect, useState } from 'react';
import { Address } from '@/components/address';
import { AnalysisFailure, AnalysisStepper } from '@/components/report/analysis-states';
import { ReportView } from '@/components/report/report-view';
import { setSessionHint } from '@/components/wallet-provider';
import { analyze } from '@/lib/api-client';

type Outcome = Awaited<ReturnType<typeof analyze>>;

// One request per mint at a time in this tab: React dev double-effects and back/forward re-mounts reuse it
// instead of firing a second POST (which the server would answer with 409).
const inflight = new Map<string, Promise<Outcome>>();
function run(mint: string) {
  let p = inflight.get(mint);
  if (!p) {
    p = analyze(mint).finally(() => inflight.delete(mint));
    inflight.set(mint, p);
  }
  return p;
}

/** Calls POST /api/analyze for `mint` and renders the stepper, the report, or a failure state. */
export function AnalysisRunner({ mint }: { mint: string }) {
  const [attempt, setAttempt] = useState(0);
  const key = `${mint}#${attempt}`;
  const [done, setDone] = useState<{ key: string; outcome: Outcome } | null>(null);

  useEffect(() => {
    let live = true;
    run(mint).then((outcome) => {
      if (!live) return;
      if (outcome.kind === 'unauthorized') setSessionHint(null);
      setDone({ key, outcome });
    });
    return () => {
      live = false;
    };
  }, [mint, key]);

  const outcome = done?.key === key ? done.outcome : null;
  if (!outcome) return <AnalysisStepper key={key} />;
  if (outcome.kind === 'ok') return <ReportView result={outcome.result} />;
  const retry = () => setAttempt((a) => a + 1);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Token analysis</h1>
        <p className="mt-1">
          <Address value={mint} label="mint address" />
        </p>
      </div>
      <AnalysisFailure kind={outcome.kind} onRetry={retry} onSignedIn={retry} />
    </div>
  );
}
