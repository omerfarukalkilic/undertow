'use client';

import { useState } from 'react';
import { AnalysisFailure, AnalysisStepper } from '@/components/report/analysis-states';
import { ReportView } from '@/components/report/report-view';
import { SearchBox } from '@/components/search-box';
import { WalletScan } from '@/components/wallet-scan';
import { InboxEntry } from '@/components/watch-list';
import type { FailureKind, ScanResult } from '@/lib/api-client';
import type { AnalysisResult } from '@/lib/analyze';
import type { SearchResult } from '@/lib/search';

const VIEWS = [
  'report',
  'ai_unavailable',
  'budget_exhausted',
  'not_rated',
  'revisit',
  'inbox',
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
      {view === 'revisit' && (
        <ReportView
          result={{
            ...p.analysis,
            revisit: {
              since: new Date(Date.parse(p.analysis.generatedAt) - 2 * 86_400_000).toISOString(),
              changes: [
                { kind: 'level', from: 'Medium', to: p.analysis.level, worse: true },
                ...p.analysis.signals
                  .filter((s) => s.status === 'ok' && s.severity !== 'none')
                  .slice(0, 2)
                  .map((s) => ({ kind: 'signal' as const, id: s.id, from: 'none' as const, to: s.severity, worse: true, summary: s.summary, evidence: s.evidence })),
                ...p.analysis.timeline
                  .filter((e) => e.origin === 'code')
                  .slice(0, 2)
                  .map((e) => ({ kind: 'event' as const, event: { at: e.at, kind: e.kind, severity: e.severity ?? 'medium', summary: e.summary, evidence: e.evidence } })),
              ],
            },
          }}
        />
      )}
      {view === 'inbox' && (
        <ol className="max-w-3xl space-y-4">
          <InboxEntry
            fresh
            item={{
              id: 'fixture',
              mint: p.analysis.mint,
              name: p.analysis.name,
              symbol: p.analysis.symbol,
              at: p.analysis.generatedAt,
              since: new Date(Date.parse(p.analysis.generatedAt) - 86_400_000).toISOString(),
              changes: [
                { kind: 'level', from: 'Medium', to: 'High', worse: true },
                {
                  kind: 'event',
                  event: { at: p.analysis.generatedAt, kind: 'large_sell', severity: 'high', summary: 'A single sell of $9,000, 12% of main-pool liquidity', evidence: [] },
                },
              ],
              records: {
                [`event:large_sell@${p.analysis.generatedAt}`]: [
                  { id: 'E9', source: 'derived:event:large_sell', label: 'large_sell magnitude 12', fetchedAt: p.analysis.generatedAt, value: { value: 12, usd: 9000, liquidityUsd: 75000 } },
                  {
                    id: 'E4',
                    source: 'coingecko:pool_trades',
                    label: 'Trades of top pool (sample)',
                    fetchedAt: p.analysis.generatedAt,
                    items: [{ t: Date.parse(p.analysis.generatedAt), kind: 'sell', volumeUsd: 9000, wallet: 'SAMPLEwa11et', txHash: '5'.repeat(88) }],
                    omitted: 812,
                  },
                ],
              },
            }}
          />
        </ol>
      )}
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
      {!['report', 'ai_unavailable', 'budget_exhausted', 'not_rated', 'revisit', 'inbox', 'loading', 'search', 'scan'].includes(view) && (
        <AnalysisFailure kind={view as FailureKind} onRetry={noop} onSignedIn={noop} />
      )}
    </div>
  );
}
