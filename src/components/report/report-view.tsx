import type { ReactNode } from 'react';
import type { AnalysisResult } from '@/lib/analyze';
import type { Signal } from '@/lib/signals/types';
import { Address } from '@/components/address';
import { EvidenceTags } from '@/components/evidence-tag';
import { LevelBadge } from '@/components/level-badge';
import { Notice } from '@/components/notice';
import { LinkButton } from '@/components/button';
import { notInline, ProseWithEvidence } from '@/components/report/prose';
import { EvidenceSection, RejectedSection, SignalsSection, TraceSection } from '@/components/report/sections';
import { Timeline } from '@/components/report/timeline';
import { utcLong } from '@/lib/format';
import { signalLabel } from '@/lib/labels';
import { checkCoverage } from '@/lib/report-state';

import { COINGECKO_API_URL } from '@/lib/site';

const RANK = { none: 0, low: 1, medium: 2, high: 3, critical: 4 } as const;

/** Without an AI report: the three highest-severity checked signals, straight from code. */
function KeySignals({ signals }: { signals: Signal[] }) {
  const top = signals
    .filter((s) => s.status === 'ok' && s.severity !== 'none')
    .sort((a, b) => RANK[b.severity] - RANK[a.severity])
    .slice(0, 3);
  if (!top.length) return <p className="text-muted">None of the checked signals raised a concern.</p>;
  return (
    <ul className="list-disc space-y-2 pl-5">
      {top.map((s) => (
        <li key={s.id}>
          <span className="font-medium">{signalLabel(s.id).label}:</span> {s.summary} <EvidenceTags ids={s.evidence} max={3} />
        </li>
      ))}
    </ul>
  );
}

function NoReportNotice({ reason, action }: { reason: AnalysisResult['reportError']; action?: ReactNode }) {
  if (reason === 'budget_exhausted') {
    return (
      <Notice tone="warning" title="Today's AI capacity is used up; resets at 00:00 UTC" actions={action}>
        The risk level, signals and timeline below come from code and are complete. The written report needs the AI agent; run the
        analysis again after the reset to get it. This result did not count against your daily analyses.
      </Notice>
    );
  }
  return (
    <Notice tone="warning" title="The AI report could not be produced this time" actions={action}>
      The agent did not return a usable report, so only code-computed results are shown: the risk level, signals and timeline below are
      complete. Your daily analysis was not used. Try again in a few minutes.
    </Notice>
  );
}

/** Incident case file: identity and level, summary, what happened, then expandable detail. */
export function ReportView({ result, noReportAction }: { result: AnalysisResult; noReportAction?: ReactNode }) {
  const r = result.report;
  const evidenceIds = new Set(result.evidence.map((e) => e.id));
  // the level uses only signals that could be checked: say how many, and warn when the authority checks are missing
  const coverage = checkCoverage(result.signals);
  return (
    <article className="space-y-8">
      <header className="space-y-3 border-b border-rule pb-5">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h1 className="text-3xl font-bold tracking-tight break-words">{result.symbol ?? 'Unknown token'}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              {result.name && <span className="break-words text-muted">{result.name}</span>}
              <Address value={result.mint} label="mint address" />
            </p>
          </div>
          <div className="flex flex-col items-start gap-1 sm:items-end">
            <LevelBadge level={result.level} />
            <p className="text-xs text-muted">
              Based on {coverage.checked} of {coverage.total} checks
            </p>
          </div>
        </div>
        {coverage.authorityMissing && (
          <Notice tone="warning" title="Mint/freeze authority could not be checked; the level may be understated">
            An open mint or freeze authority would raise the risk level, but the Solana RPC check did not complete. See Signals below.
          </Notice>
        )}
        <p className="text-xs text-muted">
          Risk level computed by Token Risk Agent, not a CoinGecko rating. {result.cached ? 'Cached · generated' : 'Generated'}{' '}
          <time dateTime={result.generatedAt} className="font-mono">
            {utcLong(result.generatedAt)}
          </time>
          {result.cached && ' (opening it again is free)'}. Data by{' '}
          <a href={COINGECKO_API_URL} className="text-accent underline underline-offset-2" target="_blank" rel="noopener noreferrer">
            CoinGecko API
          </a>
          .
        </p>
      </header>

      {!r && <NoReportNotice reason={result.reportError} action={noReportAction} />}

      <section aria-labelledby="summary-h" className="space-y-4">
        <h2 id="summary-h" className="sr-only">
          Summary
        </h2>
        {r ? (
          <>
            <p className="text-lg leading-relaxed break-words">
              <ProseWithEvidence text={r.summary} evidenceIds={evidenceIds} />
            </p>
            <ul className="list-disc space-y-2 pl-5">
              {r.keyPoints.map((k, i) => (
                <li key={i} className="break-words">
                  <ProseWithEvidence text={k.text} evidenceIds={evidenceIds} />{' '}
                  <EvidenceTags ids={notInline(k.figures.map((f) => f.evidence), k.text)} />
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <h3 className="font-semibold">Key signals</h3>
            <KeySignals signals={result.signals} />
          </>
        )}
      </section>

      <section aria-labelledby="happened-h">
        <h2 id="happened-h" className="mb-3 text-sm font-semibold tracking-wide text-muted">
          What happened
        </h2>
        <Timeline events={result.timeline} signals={result.signals} evidenceIds={evidenceIds} />
      </section>

      {r && r.findings.length > 0 && (
        <section aria-labelledby="findings-h">
          <h2 id="findings-h" className="mb-3 text-sm font-semibold tracking-wide text-muted">
            More findings
          </h2>
          <ul className="list-disc space-y-2 pl-5">
            {r.findings.map((f, i) => (
              <li key={i} className="break-words">
                <ProseWithEvidence text={f.text} evidenceIds={evidenceIds} />{' '}
                <EvidenceTags ids={notInline(f.figures.map((x) => x.evidence), f.text)} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="border-b border-rule">
        <SignalsSection signals={result.signals} availability={result.availability} />
        <EvidenceSection evidence={result.evidence} />
        <TraceSection trace={result.trace} ran={result.reportError !== 'budget_exhausted'} />
        {r && <RejectedSection rejected={r.rejected} />}
      </div>

      <footer className="space-y-3 text-sm text-muted">
        <p className="font-semibold text-foreground">Not financial advice.</p>
        <p>This report describes risk signals. It does not tell you to buy, sell or hold.</p>
        <LinkButton href="/">Check another token</LinkButton>
      </footer>
    </article>
  );
}
