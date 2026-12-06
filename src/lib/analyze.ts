import 'server-only';
import type { VerifiedReport } from '@/lib/agent/report-schema';
import { runAgent, type TraceEntry } from '@/lib/agent/run';
import { collectTokenData, type Availability, type AvailabilityKey, type TokenSnapshot } from '@/lib/collect';
import { getEnv } from '@/lib/env';
import { EvidenceStore, type Evidence } from '@/lib/evidence';
import { UpstreamError } from '@/lib/http';
import { detectEvents, type TimelineEvent } from '@/lib/signals/events';
import { computeLevel } from '@/lib/signals/level';
import { snapshotSignals } from '@/lib/signals/snapshot';
import type { RiskLevel, Signal } from '@/lib/signals/types';
import type { KV } from '@/lib/store/kv';
import {
  consumeQuota,
  getCachedReport,
  MAX_ANALYSIS_COST_USD,
  refundQuota,
  reserveBudget,
  setCachedReport,
  settleBudget,
} from '@/lib/store/limits';
import { verifyReport } from '@/lib/verify';

/*
 * Analysis orchestration (brief, Task 12).
 * Order: cache -> reserve budget -> consume quota -> collect -> signals/events/level -> agent -> settle -> verify -> merge -> cache.
 * Once a reservation is held, settleBudget runs exactly once (finally); refundQuota runs exactly once when quota was
 * consumed and no report was produced. The level is always computeLevel(signals): the agent cannot change it.
 */

export interface AnalysisResult {
  mint: string;
  name: string | null;
  symbol: string | null;
  level: RiskLevel;
  signals: Signal[];
  timeline: TimelineEvent[];
  report: VerifiedReport | null;
  reportError?: 'ai_unavailable' | 'budget_exhausted';
  trace: TraceEntry[];
  evidence: Evidence[];
  availability: Record<AvailabilityKey, Availability>;
  generatedAt: string;
  cached: boolean;
}

export type AnalyzeError = 'quota_exceeded' | 'budget_exhausted' | 'not_found' | 'upstream';
export interface AnalyzeOutcome {
  status: 200 | 402 | 404 | 429 | 502 | 503;
  result?: AnalysisResult;
  error?: AnalyzeError;
}

export interface AnalyzeDeps {
  kv: KV;
  wallet: string;
  plan: 'free' | 'pro';
  agent?: typeof runAgent;
  collect?: (mint: string, store: EvidenceStore) => Promise<TokenSnapshot>;
  now?: () => number;
}

type Prepared = { snapshot: TokenSnapshot; signals: Signal[]; events: TimelineEvent[]; level: RiskLevel };

const defaultCollect = (mint: string, store: EvidenceStore) => collectTokenData(mint, store);

/** Record each ok numeric snapshot signal as derived evidence so the agent can cite computed values. */
function addDerivedEvidence(signals: Signal[], store: EvidenceStore): Signal[] {
  return signals.map((s) => {
    if (s.status !== 'ok' || typeof s.value !== 'number') return s;
    const id = store.add(`derived:${s.id}`, s.summary, { value: s.value, inputs: s.evidence });
    return { ...s, evidence: [...s.evidence, id] };
  });
}

async function prepare(mint: string, store: EvidenceStore, collect: NonNullable<AnalyzeDeps['collect']>, now: number): Promise<Prepared> {
  const snapshot = await collect(mint, store);
  const snap = addDerivedEvidence(snapshotSignals(snapshot, now), store);
  const { events, signals: eventSignals } = detectEvents(snapshot, now);
  const signals = [...snap, ...eventSignals];
  return { snapshot, signals, events, level: computeLevel(signals) };
}

const collectFailure = (err: unknown): AnalyzeOutcome =>
  err instanceof UpstreamError && err.kind === 'not_found' ? { status: 404, error: 'not_found' } : { status: 502, error: 'upstream' };

const atKey = (e: TimelineEvent) => {
  const t = Date.parse(e.at);
  return Number.isNaN(t) ? Infinity : t;
};

function buildResult(mint: string, p: Prepared, store: EvidenceStore, extra: Pick<AnalysisResult, 'report' | 'reportError' | 'trace'>, now: number): AnalysisResult {
  const timeline = [...p.events, ...(extra.report?.agentEvents ?? [])].sort((a, b) => atKey(a) - atKey(b));
  const result: AnalysisResult = {
    mint,
    name: p.snapshot.name,
    symbol: p.snapshot.symbol,
    level: p.level,
    signals: p.signals,
    timeline,
    report: extra.report,
    trace: extra.trace,
    evidence: store.toJSON(),
    availability: p.snapshot.availability,
    generatedAt: new Date(now).toISOString(),
    cached: false,
  };
  if (extra.reportError) result.reportError = extra.reportError;
  return result;
}

export async function analyzeToken(mint: string, deps: AnalyzeDeps): Promise<AnalyzeOutcome> {
  const { kv, wallet, plan, agent = runAgent, collect = defaultCollect, now = Date.now } = deps;

  const hit = await getCachedReport<Omit<AnalysisResult, 'cached'>>(kv, mint);
  if (hit) return { status: 200, result: { ...hit, cached: true } };

  const reservation = await reserveBudget(kv, MAX_ANALYSIS_COST_USD, getEnv().LLM_DAILY_BUDGET_USD);
  if (!reservation.ok) {
    // no AI: deterministic signals only, no quota consumed
    const store = new EvidenceStore();
    let p: Prepared;
    try {
      p = await prepare(mint, store, collect, now());
    } catch (err) {
      return collectFailure(err);
    }
    return { status: 200, result: buildResult(mint, p, store, { report: null, reportError: 'budget_exhausted', trace: [] }, now()) };
  }

  let spentUsd = 0;
  let quotaKey: string | null = null;
  let keepQuota = false;
  try {
    const q = await consumeQuota(kv, wallet, plan);
    if (!q.ok) return { status: 429, error: 'quota_exceeded' };
    quotaKey = q.key;

    const store = new EvidenceStore();
    let p: Prepared;
    try {
      p = await prepare(mint, store, collect, now());
    } catch (err) {
      return collectFailure(err);
    }

    // until the agent reports its cost, assume the whole reservation was used
    spentUsd = MAX_ANALYSIS_COST_USD;
    let agentRes: Awaited<ReturnType<typeof runAgent>> | null = null;
    try {
      agentRes = await agent({ snapshot: p.snapshot, signals: p.signals, level: p.level, events: p.events, store, budgetUsd: MAX_ANALYSIS_COST_USD });
      spentUsd = agentRes.costUsd;
    } catch (err) {
      console.error('[analyzeToken] agent threw', err instanceof Error ? err.message : '');
    }

    if (!agentRes || agentRes.error || !agentRes.draft) {
      return { status: 200, result: buildResult(mint, p, store, { report: null, reportError: 'ai_unavailable', trace: agentRes?.trace ?? [] }, now()) };
    }

    const report = verifyReport(agentRes.draft, store);
    const result = buildResult(mint, p, store, { report, trace: agentRes.trace }, now());
    keepQuota = true;
    // `cached` is set on read, never stored
    const toCache: Partial<AnalysisResult> = { ...result };
    delete toCache.cached;
    try {
      await setCachedReport(kv, mint, toCache);
    } catch (err) {
      console.error('[analyzeToken] cache write failed', err instanceof Error ? err.message : '');
    }
    return { status: 200, result };
  } finally {
    await settleBudget(kv, reservation, spentUsd);
    if (quotaKey && !keepQuota) await refundQuota(kv, quotaKey);
  }
}
