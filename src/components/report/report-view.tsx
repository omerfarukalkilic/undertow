'use client';

import type { MouseEvent, ReactNode } from 'react';
import type { AnalysisResult } from '@/lib/analyze';
import type { Signal } from '@/lib/signals/types';
import type { Claim } from '@/lib/agent/report-schema';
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
import { levelWhy } from '@/lib/signals/level';
import { ruleText, signalMeaning } from '@/lib/level-why';
import { leadFigure } from '@/lib/lead-figure';

import { COINGECKO_API_URL } from '@/lib/site';

const RANK = { none: 0, low: 1, medium: 2, high: 3, critical: 4 } as const;

/**
 * Why the level is what it is: the rule code applied and the signals it counted, each with its figure, its evidence and
 * one plain sentence on what it means. Computed from the report's own signals by the same function as the level.
 */
function WhyLevel({ signals, ai, evidenceIds }: { signals: Signal[]; ai?: Claim[]; evidenceIds: ReadonlySet<string> }) {
  const why = levelWhy(signals);
  const byId = new Map(signals.map((s) => [s.id, s]));
  return (
    <section className="report-why" aria-labelledby="why-h" data-level={why.level.toLowerCase()}>
      <h2 id="why-h">
        Why {why.level} <span>{ruleText(why)}</span>
      </h2>
      {ai && ai.length > 0 && (
        <p className="report-why-ai">
          <span className="report-summary-tag">AI, in plain words</span>
          {ai.map((c, i) => (
            <span key={i}>
              <ProseWithEvidence text={c.text} evidenceIds={evidenceIds} /> <EvidenceTags ids={notInline(c.figures.map((f) => f.evidence), c.text)} />{' '}
            </span>
          ))}
        </p>
      )}
      {why.drivers.length > 0 && (
        <ul>
          {why.drivers.map((d) => {
            const s = byId.get(d.id);
            return (
              <li key={d.id}>
                <p>
                  <b>{signalLabel(d.id).label}</b> <span className="report-why-sev">{d.severity}</span> {s?.summary}{' '}
                  {s && <EvidenceTags ids={s.evidence} max={3} />}
                </p>
                <p className="report-why-plain">{signalMeaning(d.id)}</p>
              </li>
            );
          })}
        </ul>
      )}
      <p className="report-why-note">Set by code from the checked signals; the AI cannot change it. All signals are listed under Signals below.</p>
    </section>
  );
}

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

/** A count tile opens its section below (a plain #link without JS) and moves focus to it. */
function openSection(e: MouseEvent<HTMLAnchorElement>) {
  const el = document.getElementById(e.currentTarget.hash.slice(1));
  if (!(el instanceof HTMLDetailsElement)) return;
  e.preventDefault();
  el.open = true;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  el.querySelector('summary')?.focus({ preventScroll: true });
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
  const detailTiles = [
    { href: '#rs-signals', n: result.signals.filter((x) => x.status === 'ok').length, label: 'Signals checked' },
    { href: '#evidence', n: result.evidence.length, label: 'Evidence records' },
    { href: '#rs-trace', n: result.trace.length, label: result.trace.length === 1 ? 'Agent tool call' : 'Agent tool calls' },
    ...(r ? [{ href: '#rs-rejected', n: r.rejected.length, label: 'Rejected claims' }] : []),
  ];
  return (
    <article className="report-workspace">
      <header className="report-hero">
        <div className="studio-title">
          <i className={archived ? 'studio-token jupiter' : 'studio-token'} aria-hidden="true">{archived ? '' : (result.symbol ?? '?').slice(0, 2)}</i>
          <Title>{result.name ?? result.symbol ?? 'Unknown token'}</Title>
          <span className="studio-network">{result.symbol ?? 'Token'} / Solana</span>
          {coverage.rated ? <LevelBadge level={result.level} /> : <NotRatedBadge />}
        </div>
        <div className="report-hero-meta">
          <p>
            <span className="font-mono">{coverage.checked} of {coverage.total}</span> checks completed
            {coverage.missing.length > 0 && <> · missing: {coverage.missing.join(', ')}</>}
          </p>
          <Address value={result.mint} label="mint address" />
          {actions}
        </div>
        {r && (
          <p className="report-summary">
            <span className="report-summary-tag">AI summary</span>
            <ProseWithEvidence text={r.summary} evidenceIds={evidenceIds} />
          </p>
        )}
      </header>

      <div className="report-notes">
        {!coverage.rated && (
          <Notice tone="warning" title="Not rated: incomplete data">
            {coverage.criticalMissing.join(' and ')} could not be checked. These checks change the risk level the most (an open mint or freeze
            authority, or a token with no real market), so no level is given from partial data. Run the analysis again later; the checks that did
            complete are below.
          </Notice>
        )}
        {result.revisit && <RevisitCard revisit={result.revisit} generatedAt={result.generatedAt} evidenceIds={evidenceIds} />}
        {!r && <NoReportNotice reason={result.reportError} action={noReportAction} />}
      </div>

      {coverage.rated && <WhyLevel signals={result.signals} ai={r?.whyLevel} evidenceIds={evidenceIds} />}

      <section aria-labelledby="summary-h" className="report-keys-wrap">
        <h2 id="summary-h" className="sr-only">
          {r ? 'Key points' : 'Key signals'}
        </h2>
        {r ? (
          <ul className="report-keys">
            {r.keyPoints.map((k, i) => {
              const fig = leadFigure(k.text);
              return (
                <li key={i} className="report-key">
                  {fig && (
                    <p className="report-key-fig" aria-hidden="true">
                      {fig}
                    </p>
                  )}
                  <p className="break-words">
                    <ProseWithEvidence text={k.text} evidenceIds={evidenceIds} />{' '}
                    <EvidenceTags ids={notInline(k.figures.map((f) => f.evidence), k.text)} />
                  </p>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="report-keys-code">
            <h3 className="font-semibold">Key signals</h3>
            <KeySignals signals={result.signals} />
          </div>
        )}
      </section>

      <section aria-labelledby="happened-h">
        <h2 id="happened-h" className="sr-only">
          Event explorer
        </h2>
        <Timeline archived={archived} generatedAt={result.generatedAt} events={result.timeline} signals={result.signals} evidence={result.evidence} key={result.mint + result.generatedAt} />
      </section>

      <div className="report-cols">
        <div className="report-main">
          {r && r.findings.length > 0 && (
            <section aria-labelledby="findings-h">
              <h2 id="findings-h" className="report-h2">
                More findings <small>{r.findings.length} · each number checked against its source</small>
              </h2>
              <ul className="report-findings">
                {r.findings.map((f, i) => (
                  <li key={i} className="break-words">
                    <ProseWithEvidence text={f.text} evidenceIds={evidenceIds} />{' '}
                    <EvidenceTags ids={notInline(f.figures.map((x) => x.evidence), f.text)} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="report-details">
            <SignalsSection signals={result.signals} availability={result.availability} />
            <EvidenceSection evidence={result.evidence} />
            <TraceSection trace={result.trace} ran={result.reportError !== 'budget_exhausted'} />
            {r && <RejectedSection rejected={r.rejected} />}
          </div>
        </div>
        <aside className="report-side" aria-label="Ask and record counts">
          {ask && <AskPanel target={ask} evidenceIds={evidenceIds} />}
          <ul className="report-tiles">
            {detailTiles.map((t) => (
              <li key={t.href}>
                <a href={t.href} onClick={openSection}>
                  <b>{t.n}</b>
                  <span>{t.label}</span>
                </a>
              </li>
            ))}
          </ul>
        </aside>
      </div>

      <footer className="report-foot">
        <p>This report describes risk signals. It does not tell you to buy, sell or hold.</p>
        <p className="text-xs">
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
        {!preview && <LinkButton href="/">Check another token</LinkButton>}
      </footer>
    </article>
  );
}
