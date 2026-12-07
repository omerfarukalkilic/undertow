'use client';

import type { ReactNode } from 'react';
import type { AnalysisResult } from '@/lib/analyze';
import type { Signal } from '@/lib/signals/types';
import { Address } from '@/components/address';
import { EvidenceTags } from '@/components/evidence-tag';
import type { AskTarget } from '@/lib/api-client';
import { AskPanel } from './ask-panel';
import { LevelBadge, NotRatedBadge } from '@/components/level-badge';
import { RevisitCard } from '@/components/report/revisit-card';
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
      complete. Your daily analysis was not used. Try again in about a minute.
    </Notice>
  );
}

/** Incident case file: identity and level, summary, what happened, then expandable detail. */
/** `caseFile`: a real analysis archived as a case file (its data is as of generatedAt, the token has moved on since). */
export function ReportView({ result, noReportAction, actions, archived = false, preview = false, caseFile = false, ask }: { archived?: boolean; preview?: boolean; caseFile?: boolean; result: AnalysisResult; noReportAction?: ReactNode; actions?: ReactNode; /** where questions about this report go (none: no Q&A box) */ ask?: AskTarget }) {
  // as a preview under the home page's own h1, the token name drops to h2
  const Title = preview ? 'h2' : 'h1';
  const r = result.report;
  const evidenceIds = new Set(result.evidence.map((e) => e.id));
  // the level uses only signals that could be checked: say how many, and warn when the authority checks are missing
  const coverage = checkCoverage(result.signals);
  return (
    <article className="report-workspace space-y-8">
      <header className="studio-title">
        <i className={archived ? 'studio-token jupiter' : 'studio-token'} aria-hidden="true">{archived ? '' : (result.symbol ?? '?').slice(0, 2)}</i>
        <Title>{result.name ?? result.symbol ?? 'Unknown token'}</Title>
        <span className="studio-network">{result.symbol ?? 'Token'} / Solana</span>
        {coverage.rated ? <LevelBadge level={result.level} /> : <NotRatedBadge />}
      </header>
      <div className="studio-coverage space-y-4">
      <div className="studio-coverage-row">
      <p className="text-sm text-muted">
        <span className="font-mono">{coverage.checked} of {coverage.total}</span> checks completed
        {coverage.missing.length > 0 && <> · missing: {coverage.missing.join(', ')}</>}
      </p>
        {actions}
      </div>
      {!coverage.rated && (
        <Notice tone="warning" title="Not rated: incomplete data">
          {coverage.criticalMissing.join(' and ')} could not be checked. These checks change the risk level the most (an open mint or freeze
          authority, or a token with no real market), so no level is given from partial data. Run the analysis again later; the checks that did
          complete are below.
        </Notice>
      )}
      </div>


      {result.revisit && <RevisitCard revisit={result.revisit} generatedAt={result.generatedAt} evidenceIds={evidenceIds} />}

      {!r && <NoReportNotice reason={result.reportError} action={noReportAction} />}

      <section aria-labelledby="happened-h">
        <h2 id="happened-h" className="sr-only">
          Event explorer
        </h2>
        <Timeline archived={archived} generatedAt={result.generatedAt} events={result.timeline} signals={result.signals} evidence={result.evidence} key={result.mint + result.generatedAt} />
      </section>

      <div className="studio-report-meta"><Address value={result.mint} label="mint address" />
        <p className="text-xs text-muted">
          {archived && 'Archived example · Anonymized addresses and a sample AI report. '}
          {caseFile && 'Case file · A real analysis, kept as it came out; the data is as of the time below and the token has changed since. '}
          Risk level computed by Undertow, not a CoinGecko rating. {caseFile ? 'Archived' : result.cached ? 'Cached · generated' : 'Generated'}{' '}
          <time dateTime={result.generatedAt} className="font-mono">
            {utcLong(result.generatedAt)}
          </time>
          {result.cached && ' (opening it again is free)'}. Data by{' '}
          <a href={COINGECKO_API_URL} className="text-accent underline underline-offset-2" target="_blank" rel="noopener noreferrer">
            CoinGecko API
          </a>
          .
        </p>
      </div>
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

      {ask && <AskPanel target={ask} evidenceIds={evidenceIds} />}

      <div className="border-b border-rule">
        <SignalsSection signals={result.signals} availability={result.availability} />
        <EvidenceSection evidence={result.evidence} />
        <TraceSection trace={result.trace} ran={result.reportError !== 'budget_exhausted'} />
        {r && <RejectedSection rejected={r.rejected} />}
      </div>

      <footer className="space-y-3 text-sm text-muted">
        <p>This report describes risk signals. It does not tell you to buy, sell or hold.</p>
        {!preview && <LinkButton href="/">Check another token</LinkButton>}
      </footer>
    </article>
  );
}
