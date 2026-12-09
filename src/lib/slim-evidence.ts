import { EvidenceStore, type Evidence } from '@/lib/evidence';
import type { Figure, ReportDraft, VerifiedReport } from '@/lib/agent/report-schema';
import { normalizeText } from '@/lib/verify';

/*
 * Size control for the result that is sent to the browser and cached (Upstash rejects requests above about 1 MB).
 * Pure, no I/O. Runs after verifyReport: the agent and the verifier work on the complete EvidenceStore, only the copy that
 * goes into the result is slimmed.
 *  1. slimEvidence drops fields nobody reads (per-row tx hashes, token addresses, amounts and prices of trades) and hourly
 *     candles older than the 168 h the UI plots. Dropped candles are counted in `omitted`; kept rows keep their order and
 *     index (the API list is newest first, so the kept rows are a prefix).
 *  2. A slimmed record is kept only if every figure of a kept claim or kept agent event still resolves to the same number on it; else the
 *     record stays unslimmed.
 *  3. capEvidence is the hard cap: while the serialized result is over the cap, the largest records that no figure references
 *     and no UI reader needs become `{ omitted: true, reason: 'size' }`.
 * UI readers (volume-landscape, sale-activity, timeline) find the records by source + label prefix and read the item fields
 * listed in KEEP below.
 */

export const RESULT_TARGET_BYTES = 300_000;
export const RESULT_CAP_BYTES = 700_000;

const HOUR = 3_600_000;
const OHLCV_WINDOW_MS = 168 * HOUR;
const UI_OHLCV_LABEL = 'Hourly OHLCV of top pool ';
const UI_TRADES_LABEL = 'Trades of top pool ';
const OMITTED = { omitted: true, reason: 'size' } as const;

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Full parsed trades (collector shape) carry `txHash`; the agent's tool records are already compact and stay as they are. */
function slimTrades(value: unknown): unknown {
  if (!isRecord(value) || !Array.isArray(value.items)) return value;
  if (!value.items.some((i) => isRecord(i) && 'txHash' in i)) return value;
  const items = value.items.map((i) => {
    if (!isRecord(i) || !('txHash' in i)) return i;
    const { t, wallet, kind, volumeUsd, isAnomalous } = i;
    return isAnomalous === true ? { t, wallet, kind, volumeUsd, isAnomalous } : { t, wallet, kind, volumeUsd };
  });
  return { ...value, items };
}

/** Only the 168 h before the newest candle are kept: the UI plots that window, older rows are counted. */
function slimOhlcv(value: unknown): unknown {
  if (!isRecord(value) || !Array.isArray(value.items)) return value;
  const times = value.items.map((c) => (isRecord(c) && typeof c.t === 'number' ? c.t : NaN)).filter((t) => !Number.isNaN(t));
  if (!times.length) return value;
  const newest = Math.max(...times);
  const items = value.items.filter((c) => !isRecord(c) || typeof c.t !== 'number' || c.t >= newest - OHLCV_WINDOW_MS);
  const dropped = value.items.length - items.length;
  if (!dropped) return value;
  const prior = typeof value.omitted === 'number' ? value.omitted : 0;
  return { ...value, items, omitted: prior + dropped };
}

function slimValue(e: Evidence): unknown {
  if (e.source === 'coingecko:pool_trades' || e.source === 'coingecko:wallet_trades') return slimTrades(e.value);
  if (e.source === 'coingecko:pool_ohlcv') return slimOhlcv(e.value);
  return e.value;
}

function resolve(e: Evidence, value: unknown, path?: string): number | undefined {
  const s = new EvidenceStore();
  const id = s.add(e.source, e.label, value);
  return s.resolveNumber(id, path);
}

/**
 * Every figure the result still stands on: those of the kept claims, and those of the kept agent events. verifyReport checks
 * event figures and then keeps only the evidence ids, so the kept events are matched back to the draft (same time, kind and
 * normalized summary; a draft event that was rejected has no kept twin).
 */
export function keptFigures(report: VerifiedReport | null, draft: ReportDraft | null): Figure[] {
  if (!report) return [];
  const claims = [...report.keyPoints, ...(report.whyLevel ?? []), ...report.findings].flatMap((c) => c.figures);
  const kept = new Set(report.agentEvents.map((e) => `${e.at}|${e.kind}|${e.summary}`));
  const events = (draft?.agentEvents ?? []).filter((e) => kept.has(`${e.at}|${e.kind}|${normalizeText(e.summary)}`)).flatMap((e) => e.figures);
  return [...claims, ...events];
}

/** Slimmed copy of the evidence list; ids, sources, labels and fetchedAt never change. */
export function slimEvidence(evidence: Evidence[], figures: Figure[]): Evidence[] {
  return evidence.map((e) => {
    const value = slimValue(e);
    if (value === e.value) return e;
    const same = figures.every((f) => f.evidence !== e.id || resolve(e, value, f.path) === resolve(e, e.value, f.path));
    return same ? { ...e, value } : e;
  });
}

/** Records the hard cap must not replace: the ones a figure points at and the ones the UI reads. */
function isProtected(e: Evidence, cited: ReadonlySet<string>): boolean {
  if (cited.has(e.id)) return true;
  if (e.source === 'coingecko:pool_ohlcv') return e.label.startsWith(UI_OHLCV_LABEL);
  if (e.source === 'coingecko:pool_trades') return e.label.startsWith(UI_TRADES_LABEL);
  return false;
}

/**
 * Hard cap: `sizeOf(evidence)` is the serialized size of the whole result with that evidence list. While it is over `cap`, the
 * values of the largest unprotected records are replaced by a small marker, largest first. Returns the list as is when it fits.
 */
export function capEvidence(evidence: Evidence[], figures: Figure[], sizeOf: (evidence: Evidence[]) => number, cap = RESULT_CAP_BYTES): Evidence[] {
  let size = sizeOf(evidence);
  if (size <= cap) return evidence;
  const cited = new Set(figures.map((f) => f.evidence));
  const marker = Buffer.byteLength(JSON.stringify(OMITTED));
  const out = [...evidence];
  const candidates = evidence
    .map((e, i) => ({ i, bytes: Buffer.byteLength(JSON.stringify(e.value) ?? ''), e }))
    .filter((c) => !isProtected(c.e, cited) && c.bytes > marker)
    .sort((a, b) => b.bytes - a.bytes);
  for (const c of candidates) {
    if (size <= cap) break;
    out[c.i] = { ...c.e, value: { ...OMITTED } };
    size -= c.bytes - marker;
  }
  return out;
}

/** slim, then cap. `sizeOf` measures the full result so the cap covers everything else in it too. */
export function shrinkEvidence(evidence: Evidence[], figures: Figure[], sizeOf: (evidence: Evidence[]) => number, cap = RESULT_CAP_BYTES): Evidence[] {
  return capEvidence(slimEvidence(evidence, figures), figures, sizeOf, cap);
}
