import 'server-only';
import type { ReportDraft, VerifiedReport } from '@/lib/agent/report-schema';
import { runAgent, type AgentResult, type TraceEntry } from '@/lib/agent/run';
import { collectTokenData, type Availability, type AvailabilityKey, type TokenSnapshot } from '@/lib/collect';
import { getEnv } from '@/lib/env';
import { EvidenceStore, type Evidence } from '@/lib/evidence';
import { shortAddress } from '@/lib/format';
import { AI_RETRY_COOLDOWN_MS } from '@/lib/report-state';
import { UpstreamError } from '@/lib/http';
import { detectEvents, type TimelineEvent } from '@/lib/signals/events';
import { computeLevel } from '@/lib/signals/level';
import { snapshotSignals } from '@/lib/signals/snapshot';
import type { RiskLevel, Signal } from '@/lib/signals/types';
import type { KV } from '@/lib/store/kv';
import {
  consumeQuota,
  getCachedReport,
  getCachedSignals,
  MAX_ANALYSIS_COST_USD,
  refundQuota,
  reserveBudget,
  setCachedReport,
  setCachedSignals,
  settleBudget,
} from '@/lib/store/limits';
import { keptFigures, RESULT_CAP_BYTES, shrinkEvidence } from '@/lib/slim-evidence';
import { isEmptyReport, verifyReport } from '@/lib/verify';
import { checkCoverage } from '@/lib/report-state';
import type { Revisit } from '@/lib/revisit/diff';

/*
 * Analysis orchestration (brief, Task 12).
 * Order: cache -> per-mint lock (TTL = maxDuration) -> report cache re-check -> reserve budget -> consume quota -> collect -> signals/events/level -> agent -> settle -> verify -> merge -> cache.
 * Once a reservation is held, settleBudget runs exactly once (finally); refundQuota runs exactly once when quota was
 * consumed and no report was produced; each cleanup is isolated (logged, never thrown). Budget-exhausted (no-AI)
 * results are cached under `signals:{mint}` (300 s), never under `report:`. Agent failures (ai_unavailable, which includes a
 * report that verified to nothing) are cached there
 * too for 60 s so refreshes do not re-run the agent; a hit is served before the lock, without budget or quota.
 * readCachedAnalysis is the cache-only read behind GET /api/analyze. The level is always computeLevel(signals): the agent cannot change it.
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
  /** per viewer, never cached: what changed since this wallet's earlier look (lib/revisit) */
  revisit?: Revisit;
}

export type AnalyzeError = 'quota_exceeded' | 'budget_exhausted' | 'not_found' | 'upstream' | 'in_progress';
export interface AnalyzeOutcome {
  status: 200 | 402 | 404 | 409 | 429 | 502 | 503;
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

/**
 * Record each ok numeric signal (snapshot and event signals) as derived evidence so the agent can cite computed values:
 * `value`, `inputs` and the named summary numbers (`details`; spread first so they cannot shadow value/inputs).
 */
export function addDerivedEvidence(signals: Signal[], store: EvidenceStore): Signal[] {
  return signals.map((s) => {
    if (s.status !== 'ok' || typeof s.value !== 'number') return s;
    if (s.id.startsWith('event_') && !s.details) return s; // an event count with no printed numbers has nothing to cite
    const id = store.add(`derived:${s.id}`, s.summary, { ...s.details, value: s.value, inputs: s.evidence });
    return { ...s, evidence: [...s.evidence, id] };
  });
}

/** Record each code event's magnitude (what the agent sees and cites, e.g. % of liquidity) and its named details as derived evidence on the event. */
export function addEventEvidence(events: TimelineEvent[], store: EvidenceStore): TimelineEvent[] {
  return events.map((e) => {
    if (!Number.isFinite(e.magnitude)) return e;
    const id = store.add(`derived:event:${e.kind}`, `${e.kind} magnitude ${e.magnitude}: ${e.summary}`, { ...e.details, value: e.magnitude, inputs: e.evidence });
    return { ...e, evidence: [...e.evidence, id] };
  });
}

const FAILED: ReadonlySet<Availability> = new Set(['error', 'plan']);

async function prepare(mint: string, store: EvidenceStore, collect: NonNullable<AnalyzeDeps['collect']>, now: number): Promise<Prepared> {
  const snapshot = await collect(mint, store);
  // CoinGecko itself failed (bad key, outage, rate limit): the level would be computed from nothing and read as Low.
  // Abort before the agent; callers refund the quota and settle the reservation at 0. collect has logged the reasons.
  if (FAILED.has(snapshot.availability.pools) && FAILED.has(snapshot.availability.info)) {
    throw new UpstreamError('upstream', 'Market data sources failed');
  }
  const snap = addDerivedEvidence(snapshotSignals(snapshot, now), store);
  const detected = detectEvents(snapshot, now);
  const eventSignals = addDerivedEvidence(detected.signals, store);
  const events = addEventEvidence(detected.events, store);
  const signals = [...snap, ...eventSignals];
  return { snapshot, signals, events, level: computeLevel(signals) };
}

/** Code-only signals, events and level for a token, with the evidence they cite: no agent, quota, budget or cache. The watchlist's check. */
export async function computeSignals(
  mint: string,
  collect: NonNullable<AnalyzeDeps['collect']> = defaultCollect,
  now: number = Date.now(),
): Promise<Prepared & { store: EvidenceStore }> {
  const store = new EvidenceStore();
  return { ...(await prepare(mint, store, collect, now)), store };
}

const collectFailure = (err: unknown): AnalyzeOutcome =>
  err instanceof UpstreamError && err.kind === 'not_found' ? { status: 404, error: 'not_found' } : { status: 502, error: 'upstream' };

const atKey = (e: TimelineEvent) => {
  const t = Date.parse(e.at);
  return Number.isNaN(t) ? Infinity : t;
};

const byteSize = (v: unknown) => Buffer.byteLength(JSON.stringify(v));

const SAME_EVENT_MS = 3_600_000;

/**
 * Code events plus the agent's own, sorted by time. An agent event that restates a code event (same kind, within an hour)
 * is left out of the timeline: the reader would see the same thing twice. It stays in report.agentEvents.
 */
export function mergeTimeline(code: TimelineEvent[], agent: TimelineEvent[]): TimelineEvent[] {
  const repeats = (a: TimelineEvent) => code.some((c) => c.kind === a.kind && Math.abs(atKey(c) - atKey(a)) <= SAME_EVENT_MS);
  return [...code, ...agent.filter((a) => !repeats(a))].sort((a, b) => atKey(a) - atKey(b));
}

function buildResult(mint: string, p: Prepared, store: EvidenceStore, extra: Pick<AnalysisResult, 'report' | 'reportError' | 'trace'>, now: number, draft: ReportDraft | null = null): AnalysisResult {
  const timeline = mergeTimeline(p.events, extra.report?.agentEvents ?? []);
  const result: AnalysisResult = {
    mint,
    name: p.snapshot.name,
    symbol: p.snapshot.symbol,
    level: p.level,
    signals: p.signals,
    timeline,
    report: extra.report,
    trace: extra.trace,
    evidence: [],
    availability: p.snapshot.availability,
    generatedAt: new Date(now).toISOString(),
    cached: false,
  };
  if (extra.reportError) result.reportError = extra.reportError;
  // the store stays complete for the agent and the verifier; only the copy in the result (browser, cache) is slimmed
  result.evidence = shrinkEvidence(store.toJSON(), keptFigures(extra.report, draft), (evidence) => byteSize({ ...result, evidence }));
  const bytes = byteSize(result);
  if (bytes > RESULT_CAP_BYTES) console.warn(`[analyzeToken] result over the size cap mint=${mint} bytes=${bytes}`);
  return result;
}

/** Result without the read-side `cached` flag, for storage. */
function forCache(result: AnalysisResult): Omit<AnalysisResult, 'cached'> {
  const v: Partial<AnalysisResult> = { ...result };
  delete v.cached;
  delete v.revisit;
  return v as Omit<AnalysisResult, 'cached'>;
}

/** Run `fn`, log and swallow its error: cleanup steps must not skip each other or replace a result. */
async function safely(what: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.error(`[analyzeToken] ${what} failed`, err instanceof Error ? err.message : '');
  }
}

// equal to the route's maxDuration: a slow run must not lose its lock to a second, paid run
const LOCK_TTL_SEC = 300;
export const AI_ERROR_TTL_SEC = AI_RETRY_COOLDOWN_MS / 1000; // the UI disables "Run full analysis" for the same 60 s

type Stored = Omit<AnalysisResult, 'cached'>;

/** Cache-only read: no budget, no quota, no upstream calls. AI report first, then a no-AI result, else null. */
export async function readCachedAnalysis(mint: string, kv: KV): Promise<AnalysisResult | null> {
  const report = await getCachedReport<Stored>(kv, mint);
  if (report) return { ...report, cached: true };
  const signals = await getCachedSignals<Stored>(kv, mint);
  return signals ? { ...signals, cached: true } : null;
}

/** Filled in while an analysis runs; read once by logAnalysis after settle/refund and lock release. */
interface RunLog {
  costUsd: number; // the amount settled against the daily budget (0 when nothing was reserved)
  agent: AgentResult | null;
  emptyReport?: boolean; // the agent's report verified to nothing and was dropped (outcome ai_unavailable)
}

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

function outcomeOf(out: AnalyzeOutcome | undefined): string {
  if (!out) return 'error';
  if (out.result) return out.result.report ? 'report' : (out.result.reportError ?? 'no_report');
  return out.error ?? 'error';
}

/**
 * One structured line per analysis (every outcome, cache hits included) for cost and failure monitoring.
 * No secrets; the wallet is shortened.
 */
function logAnalysis(mint: string, deps: AnalyzeDeps, out: AnalyzeOutcome | undefined, log: RunLog, ms: number): void {
  try {
    const report = out?.result?.report ?? null;
    const u = log.agent?.usage;
    const line = {
      evt: 'analysis',
      mint,
      wallet: shortAddress(deps.wallet),
      plan: deps.plan,
      status: out?.status ?? 500,
      outcome: outcomeOf(out),
      cached: out?.result?.cached ?? false,
      agentError: log.agent?.error,
      emptyReport: log.emptyReport ?? false,
      costUsd: round4(log.costUsd),
      apiCalls: u?.apiCalls ?? 0,
      toolCalls: log.agent?.trace.length ?? 0,
      inTok: u?.inputTokens ?? 0,
      outTok: u?.outputTokens ?? 0,
      cacheReadTok: u?.cacheReadTokens ?? 0,
      cacheWriteTok: u?.cacheWriteTokens ?? 0,
      kept: { keyPoints: report?.keyPoints.length ?? 0, whyLevel: report?.whyLevel?.length ?? 0, findings: report?.findings.length ?? 0, events: report?.agentEvents.length ?? 0 },
      rejected: report?.rejected.length ?? 0,
      feedback: log.agent?.feedback ?? false,
      rejectedFirst: log.agent?.feedback ? (log.agent.rejectedFirst ?? null) : null,
      ms,
      bytes: out?.result ? byteSize(out.result) : 0,
    };
    console.info(JSON.stringify(line));
  } catch {
    // logging must never change the outcome
  }
}

export async function analyzeToken(mint: string, deps: AnalyzeDeps): Promise<AnalyzeOutcome> {
  const t0 = Date.now();
  const log: RunLog = { costUsd: 0, agent: null };
  let out: AnalyzeOutcome | undefined;
  try {
    out = await analyzeLocked(mint, deps, log);
    return out;
  } finally {
    logAnalysis(mint, deps, out, log, Date.now() - t0);
  }
}

async function analyzeLocked(mint: string, deps: AnalyzeDeps, log: RunLog): Promise<AnalyzeOutcome> {
  const { kv } = deps;
  const hit = await getCachedReport<Stored>(kv, mint);
  if (hit) return { status: 200, result: { ...hit, cached: true } };
  // a recent agent failure: serve it instead of re-running the agent (60 s, see AI_ERROR_TTL_SEC)
  const failed = await getCachedSignals<Stored>(kv, mint);
  if (failed?.reportError === 'ai_unavailable') return { status: 200, result: { ...failed, cached: true } };

  // one analysis per mint at a time: concurrent requests would each collect (and maybe run the agent)
  const lockKey = `lock:analyze:${mint}`;
  if (!(await kv.set(lockKey, 1, { nx: true, ttlSec: LOCK_TTL_SEC }))) return { status: 409, error: 'in_progress' };
  try {
    // a run that finished between the cache read above and taking the lock: serve it instead of paying again
    const late = await getCachedReport<Stored>(kv, mint);
    if (late) return { status: 200, result: { ...late, cached: true } };
    return await analyzeUnlocked(mint, deps, log);
  } finally {
    await safely('lock release', () => kv.del(lockKey));
  }
}

async function analyzeUnlocked(mint: string, deps: AnalyzeDeps, log: RunLog): Promise<AnalyzeOutcome> {
  const { kv, wallet, plan, agent = runAgent, collect = defaultCollect, now = Date.now } = deps;
  const requestStart = now(); // the agent's deadlines count from here: collection time is part of the 300 s

  const reservation = await reserveBudget(kv, MAX_ANALYSIS_COST_USD, getEnv().LLM_DAILY_BUDGET_USD, undefined, { free: plan !== 'pro' });
  if (!reservation.ok) {
    // no AI: deterministic signals only, no quota consumed; cached briefly so it cannot drain upstream credits
    const prev = await getCachedSignals<Omit<AnalysisResult, 'cached'>>(kv, mint);
    if (prev) return { status: 200, result: { ...prev, cached: true } };
    const store = new EvidenceStore();
    let p: Prepared;
    try {
      p = await prepare(mint, store, collect, now());
    } catch (err) {
      return collectFailure(err);
    }
    const result = buildResult(mint, p, store, { report: null, reportError: 'budget_exhausted', trace: [] }, now());
    await safely('signals cache write', () => setCachedSignals(kv, mint, forCache(result)));
    return { status: 200, result };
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
      agentRes = await agent({ snapshot: p.snapshot, signals: p.signals, level: p.level, criticalMissing: checkCoverage(p.signals).criticalMissing, events: p.events, store, budgetUsd: MAX_ANALYSIS_COST_USD, startedAt: requestStart });
      spentUsd = agentRes.costUsd;
      log.agent = agentRes;
    } catch (err) {
      console.error('[analyzeToken] agent threw', err instanceof Error ? err.message : '');
    }

    if (!agentRes || agentRes.error || !agentRes.draft) {
      const result = buildResult(mint, p, store, { report: null, reportError: 'ai_unavailable', trace: agentRes?.trace ?? [] }, now());
      await safely('signals cache write', () => setCachedSignals(kv, mint, forCache(result), AI_ERROR_TTL_SEC));
      return { status: 200, result };
    }

    const report = verifyReport(agentRes.draft, store, undefined, now(), checkCoverage(p.signals).rated ? p.level : 'Not rated');
    if (isEmptyReport(report)) {
      // nothing verified: handled like an agent failure (quota refunded, 60 s failure cache, retry allowed), so an
      // empty report is neither charged nor served from the report cache to the next reader
      log.emptyReport = true;
      const failed = buildResult(mint, p, store, { report: null, reportError: 'ai_unavailable', trace: agentRes.trace }, now());
      await safely('signals cache write', () => setCachedSignals(kv, mint, forCache(failed), AI_ERROR_TTL_SEC));
      return { status: 200, result: failed };
    }
    const result = buildResult(mint, p, store, { report, trace: agentRes.trace }, now(), agentRes.draft);
    keepQuota = true;
    await safely('report cache write', () => setCachedReport(kv, mint, forCache(result)));
    return { status: 200, result };
  } finally {
    const q = quotaKey;
    log.costUsd = spentUsd;
    await safely('settleBudget', () => settleBudget(kv, reservation, spentUsd));
    if (q && !keepQuota) await safely('refundQuota', () => refundQuota(kv, q));
  }
}
