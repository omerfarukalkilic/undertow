import type { Pool } from '@/lib/coingecko/schemas';
import type { RiskLevel, Severity, Signal } from '@/lib/signals/types';

/*
 * Calibration: does a signal that fires today say anything about what happens to the token next week?
 * Prospective on purpose. CoinGecko keeps no history of top holders and only 24h of trades, so signals computed today
 * for a token that already crashed would be computed from after the crash. Instead the code signals are recorded
 * first (committed to git, which timestamps them) and the outcome is measured a week later.
 * Pure functions here; the two runs live in scripts/calibration-*.capture.ts. Definitions: calibration/METHOD.md.
 */

export const METHOD_VERSION = 1;
/** a fall to 10% of the starting value or less */
export const CRASH_RATIO = 0.1;
/** fired = checked and rated at least this */
export const FIRED: ReadonlySet<Severity> = new Set(['medium', 'high', 'critical']);

export type CohortSource = 'new' | 'trending';
export interface CohortEntry {
  mint: string;
  source: CohortSource;
  pool: string;
  poolCreatedAt: string | null;
}

const QUOTE_FREE = (id: string | null, quote: ReadonlySet<string>) => {
  if (!id?.startsWith('solana_')) return null;
  const mint = id.slice('solana_'.length);
  return mint && !quote.has(mint) ? mint : null;
};

/**
 * One entry per base mint, in list order, at most `perSource` from each source. Capped per source so brand-new pools
 * (nearly all rated Critical on day 0) cannot fill the cohort and leave nothing to compare levels with.
 */
export function selectCohort(lists: Array<{ source: CohortSource; pools: Pool[] }>, quote: ReadonlySet<string>, perSource: number): CohortEntry[] {
  const out = new Map<string, CohortEntry>();
  const count: Record<CohortSource, number> = { new: 0, trending: 0 };
  for (const { source, pools } of lists) {
    for (const p of pools) {
      if (count[source] >= perSource) break;
      const mint = QUOTE_FREE(p.baseTokenId, quote);
      if (!mint || out.has(mint)) continue;
      out.set(mint, { mint, source, pool: p.address, poolCreatedAt: p.poolCreatedAt });
      count[source]++;
    }
  }
  return [...out.values()];
}

export interface SignalRecord {
  id: string;
  status: Signal['status'];
  severity: Severity;
  value: number | boolean | null;
}

export interface SnapshotRecord extends CohortEntry {
  at: string;
  /** null when collection failed; the token is then excluded and counted */
  error?: string;
  level?: RiskLevel;
  rated?: boolean;
  /** USD price of the mint, and the traded liquidity, at the snapshot */
  priceUsd?: number | null;
  liquidityUsd?: number | null;
  /** the pool the outcome reads price history from */
  topPool?: string | null;
  signals?: SignalRecord[];
}

export const toSignalRecords = (signals: Signal[]): SignalRecord[] =>
  signals.map(({ id, status, severity, value }) => ({ id, status, severity, value: typeof value === 'number' && !Number.isFinite(value) ? null : value }));

export interface OutcomeInput {
  /** CoinGecko lists no pool for the mint any more */
  noPools: boolean;
  priceUsd: number | null;
  liquidityUsd: number | null;
  /** lowest hourly low of the snapshot's top pool between snapshot and outcome, in the mint's USD price */
  minPriceUsd: number | null;
}

export type Outcome = { status: 'crashed' | 'survived'; anyTimeCrash: boolean | null; reasons: readonly string[] } | { status: 'unknown'; reason: string };

/**
 * Primary outcome, fixed before any outcome was seen (METHOD.md): crashed when the pools are gone, the price is at or
 * below 10% of the snapshot price, or traded liquidity is at or below 10% of the snapshot's. Secondary: the price was
 * at or below 10% at any hour in between (catches pump-and-dump that partly recovered).
 */
export function classifyOutcome(start: Pick<SnapshotRecord, 'priceUsd' | 'liquidityUsd'>, end: OutcomeInput): Outcome {
  const p0 = start.priceUsd ?? null;
  const l0 = start.liquidityUsd ?? null;
  const anyTime = p0 && p0 > 0 && end.minPriceUsd !== null ? end.minPriceUsd <= CRASH_RATIO * p0 : null;
  if (end.noPools) return { status: 'crashed', anyTimeCrash: anyTime ?? true, reasons: ['no_pools'] };
  if (!p0 || p0 <= 0) return { status: 'unknown', reason: 'no_start_price' };
  if (end.priceUsd === null && end.liquidityUsd === null) return { status: 'unknown', reason: 'no_end_data' };
  const reasons: string[] = [];
  if (end.priceUsd !== null && end.priceUsd <= CRASH_RATIO * p0) reasons.push('price');
  if (l0 && l0 > 0 && end.liquidityUsd !== null && end.liquidityUsd <= CRASH_RATIO * l0) reasons.push('liquidity');
  return { status: reasons.length ? 'crashed' : 'survived', anyTimeCrash: anyTime, reasons };
}

/** Wilson score interval, 95%. */
export function wilson(k: number, n: number): [number, number] | null {
  if (n === 0) return null;
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}

export interface Rate {
  n: number;
  crashed: number;
  rate: number | null;
  ci: [number, number] | null;
}
const rateOf = (rows: Array<{ crashed: boolean }>): Rate => {
  const n = rows.length;
  const crashed = rows.filter((r) => r.crashed).length;
  return { n, crashed, rate: n ? crashed / n : null, ci: wilson(crashed, n) };
};

export interface SignalStats {
  id: string;
  /** fired: checked and rated medium or above */
  fired: Rate;
  /** checked but rated none or low */
  quiet: Rate;
  notChecked: number;
  /** share of crashed tokens (with this signal checked) where it fired */
  recall: number | null;
  /** crash rate when fired / crash rate when quiet */
  lift: number | null;
}

export interface Report {
  methodVersion: number;
  measured: number;
  excluded: Record<string, number>;
  base: Rate;
  baseAnyTime: Rate;
  byLevel: Record<string, Rate>;
  signals: SignalStats[];
}

export interface Joined {
  snap: SnapshotRecord;
  outcome: Outcome;
}

export function summarize(rows: Joined[], key: 'primary' | 'anyTime' = 'primary'): Report {
  const excluded: Record<string, number> = {};
  const measured: Array<{ snap: SnapshotRecord; crashed: boolean; anyTime: boolean | null }> = [];
  for (const { snap, outcome } of rows) {
    if (snap.error) excluded.snapshot_failed = (excluded.snapshot_failed ?? 0) + 1;
    else if (outcome.status === 'unknown') excluded[outcome.reason] = (excluded[outcome.reason] ?? 0) + 1;
    else measured.push({ snap, crashed: outcome.status === 'crashed', anyTime: outcome.anyTimeCrash });
  }
  const pick = (r: (typeof measured)[number]) => ({ crashed: key === 'primary' ? r.crashed : r.anyTime === true });

  const byLevel: Record<string, Rate> = {};
  for (const lvl of ['Low', 'Medium', 'High', 'Critical', 'Not rated']) {
    byLevel[lvl] = rateOf(measured.filter((r) => (r.snap.rated ? r.snap.level : 'Not rated') === lvl).map(pick));
  }

  const ids = [...new Set(measured.flatMap((r) => (r.snap.signals ?? []).map((s) => s.id)))].sort();
  const signals = ids.map((id): SignalStats => {
    const fired: Array<{ crashed: boolean }> = [];
    const quiet: Array<{ crashed: boolean }> = [];
    let notChecked = 0;
    for (const r of measured) {
      const s = r.snap.signals?.find((x) => x.id === id);
      if (!s || s.status !== 'ok') notChecked++;
      else (FIRED.has(s.severity) ? fired : quiet).push(pick(r));
    }
    const f = rateOf(fired);
    const q = rateOf(quiet);
    const crashedChecked = f.crashed + q.crashed;
    return {
      id,
      fired: f,
      quiet: q,
      notChecked,
      recall: crashedChecked ? f.crashed / crashedChecked : null,
      lift: f.rate !== null && q.rate ? f.rate / q.rate : null,
    };
  });

  return {
    methodVersion: METHOD_VERSION,
    measured: measured.length,
    excluded,
    base: rateOf(measured.map(pick)),
    baseAnyTime: rateOf(measured.map((r) => ({ crashed: r.anyTime === true }))),
    byLevel,
    signals,
  };
}

/** The outcome is measured a week after the snapshot: no token may be measured earlier than that. */
export const OUTCOME_AFTER_MS = 7 * 24 * 3_600_000;

/** When the outcome run may start: a week after the last record was taken (each record keeps its own time). */
export function outcomeDueAt(records: ReadonlyArray<Pick<SnapshotRecord, 'at'>>): string | null {
  const last = Math.max(...records.map((r) => Date.parse(r.at)).filter(Number.isFinite));
  return Number.isFinite(last) ? new Date(last + OUTCOME_AFTER_MS).toISOString() : null;
}

export interface DayZero {
  methodVersion: number;
  snapshotAt: string | null;
  dueAt: string | null;
  total: number;
  failed: number;
  bySource: Record<CohortSource, number>;
  /** day-0 level of each recorded token; 'Not rated' when a critical check was missing */
  byLevel: Record<string, number>;
}

/** What the snapshot alone says, before any outcome: shown while the measurement is pending. */
export function dayZero(records: readonly SnapshotRecord[]): DayZero {
  const byLevel: Record<string, number> = { Low: 0, Medium: 0, High: 0, Critical: 0, 'Not rated': 0 };
  const bySource: Record<CohortSource, number> = { new: 0, trending: 0 };
  let failed = 0;
  for (const r of records) {
    bySource[r.source]++;
    if (r.error) failed++;
    else byLevel[r.rated ? (r.level ?? 'Not rated') : 'Not rated']++;
  }
  const first = records.map((r) => r.at).sort()[0] ?? null;
  return { methodVersion: METHOD_VERSION, snapshotAt: first, dueAt: outcomeDueAt(records), total: records.length, failed, bySource, byLevel };
}

/** What the calibration page shows: the day-0 summary, and the outcome report once it was measured. */
export interface CalibrationPageData extends DayZero {
  report: { at: string; primary: Report; anyTime: Report } | null;
}
