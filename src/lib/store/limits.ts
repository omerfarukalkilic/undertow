import type { KV } from './kv';

type Clock = () => number;
const sysNow: Clock = () => Date.now();
const DAY_MS = 86_400_000;

const dayKey = (now: Clock) => new Date(now()).toISOString().slice(0, 10);

export const QUOTA_LIMITS = { free: 3, pro: 10 } as const;
/** Questions about a report per day (Q&A), counted apart from analyses. */
export const ASK_QUOTA_LIMITS = { free: 3, pro: 20 } as const;

export async function consumeQuota(
  kv: KV,
  wallet: string,
  plan: 'free' | 'pro',
  now: Clock = sysNow,
  kind: 'analyze' | 'ask' = 'analyze',
): Promise<{ ok: boolean; used: number; limit: number; key: string }> {
  const limit = (kind === 'ask' ? ASK_QUOTA_LIMITS : QUOTA_LIMITS)[plan];
  const key = kind === 'ask' ? `quota:ask:${wallet}:${dayKey(now)}` : `quota:${wallet}:${dayKey(now)}`;
  const used = await kv.incrBy(key, 1, 48 * 3600);
  if (used > limit) {
    await kv.incrBy(key, -1);
    return { ok: false, used: limit, limit, key };
  }
  return { ok: true, used, limit, key };
}

/** Refund one use on the exact key consumeQuota incremented (day-pinned); never goes below 0. */
export async function refundQuota(kv: KV, key: string): Promise<void> {
  const n = await kv.incrBy(key, -1);
  if (n < 0) await kv.incrBy(key, -n);
}

/** USD per million tokens. */
export interface PriceCard {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number; // 5-minute cache write
}

const OPUS: PriceCard = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };
const SONNET: PriceCard = { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 };
const HAIKU_SHORT: PriceCard = { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 };
const HAIKU_LONG: PriceCard = { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 };
/** Unknown model id (e.g. a typo in ANTHROPIC_MODEL): never cheaper than any known card, so the budget can only over-count. */
const FALLBACK: PriceCard = { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 };

/** Haiku is priced by prompt size (input + cache read + cache write of one request). */
export const HAIKU_LONG_PROMPT_TOKENS = 100_000;

/** Price card for a model id; for Haiku, `promptTokens` picks the tier (unknown: the safe, longer tier). */
export function priceCard(model: string, promptTokens: number = Infinity): PriceCard {
  switch (model) {
    case 'claude-opus-5-5':
      return OPUS;
    case 'claude-sonnet-5-5':
      return SONNET;
    case 'claude-haiku-5-5':
      return promptTokens > HAIKU_LONG_PROMPT_TOKENS ? HAIKU_LONG : HAIKU_SHORT;
    default:
      return FALLBACK;
  }
}

export function usageCostUsd(
  u: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  },
  model: string,
): number {
  const read = u.cache_read_input_tokens ?? 0;
  const write = u.cache_creation_input_tokens ?? 0;
  const c = priceCard(model, u.input_tokens + read + write);
  return (u.input_tokens * c.input + read * c.cacheRead + write * c.cacheWrite + u.output_tokens * c.output) / 1e6;
}

const budgetKey = (day: string) => `budget:${day}`;

/** Per-analysis cost estimate callers reserve up front (a ceiling, settled to actual afterwards). */
export const MAX_ANALYSIS_COST_USD = 0.5;

export type BudgetReservation = { ok: boolean; reservationMicro: number; dayKey: string; freeKey?: string };

/** Share of the daily cap Free analyses may use: free sign-ins cannot spend what paying users need. */
export const FREE_BUDGET_SHARE = 0.6;
const freeBudgetKey = (day: string) => `budget:free:${day}`;

/**
 * Atomically reserve estUsd against the daily cap: incrBy first, roll back if over. With `free`, the reservation also
 * counts against the Free share (FREE_BUDGET_SHARE of the cap), and is refused when that share is used up.
 */
export async function reserveBudget(
  kv: KV,
  estUsd: number,
  capUsd: number,
  now: Clock = sysNow,
  opts: { free?: boolean } = {},
): Promise<BudgetReservation> {
  if (!Number.isFinite(estUsd) || estUsd < 0) throw new Error('reserveBudget: estUsd must be a finite non-negative number');
  const day = dayKey(now);
  const key = budgetKey(day);
  const reservationMicro = Math.ceil(estUsd * 1e6);
  const freeKey = opts.free ? freeBudgetKey(day) : undefined;
  if (freeKey) {
    const freeTotal = await kv.incrBy(freeKey, reservationMicro, 48 * 3600);
    if (freeTotal > Math.round(capUsd * FREE_BUDGET_SHARE * 1e6)) {
      await kv.incrBy(freeKey, -reservationMicro);
      return { ok: false, reservationMicro, dayKey: key };
    }
  }
  const total = await kv.incrBy(key, reservationMicro, 48 * 3600);
  if (total > Math.round(capUsd * 1e6)) {
    await kv.incrBy(key, -reservationMicro);
    if (freeKey) await kv.incrBy(freeKey, -reservationMicro);
    return { ok: false, reservationMicro, dayKey: key };
  }
  return { ok: true, reservationMicro, dayKey: key, ...(freeKey ? { freeKey } : {}) };
}

/** Adjust the reservation to actual spend on the same day key(s) it was made on. */
export async function settleBudget(kv: KV, reservation: BudgetReservation, actualUsd: number): Promise<void> {
  if (!Number.isFinite(actualUsd) || actualUsd < 0) return; // keep the full reservation
  const delta = Math.ceil(actualUsd * 1e6) - reservation.reservationMicro;
  if (delta === 0) return;
  await kv.incrBy(reservation.dayKey, delta);
  if (reservation.freeKey) await kv.incrBy(reservation.freeKey, delta);
}

/** Read-only, for UI ("capacity left"); not a gate (use reserveBudget). */
export async function budgetAvailable(kv: KV, capUsd: number, now: Clock = sysNow): Promise<boolean> {
  const micro = (await kv.get<number>(budgetKey(dayKey(now)))) ?? 0;
  return micro < Math.round(capUsd * 1e6);
}

const REPORT_TTL_SEC = 900;

export async function getCachedReport<T>(kv: KV, mint: string): Promise<T | null> {
  return kv.get<T>(`report:${mint}`);
}

export async function setCachedReport(kv: KV, mint: string, value: unknown): Promise<void> {
  await kv.set(`report:${mint}`, value, { ttlSec: REPORT_TTL_SEC });
}

const SIGNALS_TTL_SEC = 300;

/** No-AI (budget exhausted) results, kept apart from `report:` so a report hit always means an AI report. */
export async function getCachedSignals<T>(kv: KV, mint: string): Promise<T | null> {
  return kv.get<T>(`signals:${mint}`);
}

export async function setCachedSignals(kv: KV, mint: string, value: unknown, ttlSec: number = SIGNALS_TTL_SEC): Promise<void> {
  await kv.set(`signals:${mint}`, value, { ttlSec });
}

/** Fixed-window counter; true when the request is allowed. */
export async function rateLimitIp(
  kv: KV,
  ip: string,
  limit = 30,
  windowSec = 60,
  now: Clock = sysNow,
): Promise<boolean> {
  const windowStart = Math.floor(now() / 1000 / windowSec) * windowSec;
  const n = await kv.incrBy(`rl:${ip}:${windowStart}`, 1, windowSec * 2);
  return n <= limit;
}

/**
 * `pro:{wallet}`: the pass end plus the payment signatures that extended it (newest last, bounded), so a grant and
 * its signature land in one write. Records written before signatures were kept are a bare ISO string.
 */
type ProRecord = { until: string; sigs: string[] };
const PRO_SIGS_KEPT = 50;
function readPro(v: ProRecord | string | null): ProRecord | null {
  if (v === null) return null;
  return typeof v === 'string' ? { until: v, sigs: [] } : v;
}

export async function getPlan(
  kv: KV,
  wallet: string,
  now: Clock = sysNow,
): Promise<{ plan: 'free' | 'pro'; proUntil?: string }> {
  const rec = readPro(await kv.get<ProRecord | string>(`pro:${wallet}`));
  if (rec && Date.parse(rec.until) > now()) return { plan: 'pro', proUntil: rec.until };
  return { plan: 'free' };
}

/**
 * Extend Pro by `days` for the payment `signature`. Idempotent per signature: a signature already in the record
 * returns the current end unchanged, so a retried confirmation never extends twice. Read-modify-write: callers hold
 * the per-wallet lock (payment.ts) so concurrent grants for one wallet do not overwrite each other.
 */
export async function grantPro(kv: KV, wallet: string, signature: string, days = 30, now: Clock = sysNow): Promise<string> {
  const cur = readPro(await kv.get<ProRecord | string>(`pro:${wallet}`));
  if (cur?.sigs.includes(signature)) return cur.until;
  const base = Math.max(now(), cur ? Date.parse(cur.until) || 0 : 0);
  const until = new Date(base + days * DAY_MS).toISOString();
  await kv.set(`pro:${wallet}`, { until, sigs: [...(cur?.sigs ?? []), signature].slice(-PRO_SIGS_KEPT) } satisfies ProRecord);
  return until;
}
