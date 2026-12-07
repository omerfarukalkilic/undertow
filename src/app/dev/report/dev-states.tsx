'use client';

import { useState } from 'react';
import { AnalysisFailure, AnalysisStepper } from '@/components/report/analysis-states';
import { ReportView } from '@/components/report/report-view';
import { SearchBox } from '@/components/search-box';
import { WalletScan } from '@/components/wallet-scan';
import type { FailureKind, ScanResult } from '@/lib/api-client';
import type { AnalysisResult } from '@/lib/analyze';
import type { SearchResult } from '@/lib/search';

const VIEWS = [
  'report',
  'ai_unavailable',
  'budget_exhausted',
  'not_rated',
  'loading',
  'unauthorized',
  'quota',
  'in_progress',
  'not_found',
  'upstream',
  'rate_limited',
  'misconfigured',
  'network',
  'search',
  'scan',
] as const;
type View = (typeof VIEWS)[number];

export function DevStates(p: { analysis: AnalysisResult; noAi: AnalysisResult; search: { q: string; results: SearchResult[] }; scan: ScanResult }) {
  const [view, setView] = useState<View>('report');
  const noop = () => {};
  return (
    <div className="space-y-8">
      <div className="space-y-2 rounded-md border border-dashed border-border p-3 text-sm">
        <p className="font-semibold">Dev fixtures (not in production). No API is called on this page.</p>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Fixture state">
          {VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className="min-h-8 rounded px-2 font-mono text-xs aria-pressed:bg-accent aria-pressed:text-accent-foreground"
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      {view === 'report' && <ReportView result={p.analysis} />}
      {view === 'ai_unavailable' && <ReportView result={{ ...p.noAi, reportError: 'ai_unavailable' }} />}
      {view === 'budget_exhausted' && <ReportView result={p.noAi} />}
      {view === 'not_rated' && (
        <ReportView
          result={{
            ...p.analysis,
            signals: p.analysis.signals.map((s) => (s.id === 'mint_authority' || s.id === 'freeze_authority' ? { ...s, status: 'unavailable', severity: 'none', value: null } : s)),
          }}
        />
      )}
      {view === 'loading' && <AnalysisStepper />}
      {view === 'search' && <SearchBox initial={p.search} />}
      {view === 'scan' && <WalletScan initial={p.scan} />}
      {!['report', 'ai_unavailable', 'budget_exhausted', 'not_rated', 'loading', 'search', 'scan'].includes(view) && (
        <AnalysisFailure kind={view as FailureKind} onRetry={noop} onSignedIn={noop} />
      )}
    </div>
  );
}
