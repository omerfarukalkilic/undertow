import type { KV } from './kv';

type Clock = () => number;
const sysNow: Clock = () => Date.now();
const DAY_MS = 86_400_000;

const dayKey = (now: Clock) => new Date(now()).toISOString().slice(0, 10);

export const QUOTA_LIMITS = { free: 3, pro: 10 } as const;

export async function consumeQuota(
  kv: KV,
  wallet: string,
  plan: 'free' | 'pro',
  now: Clock = sysNow,
): Promise<{ ok: boolean; used: number; limit: number; key: string }> {
  const limit = QUOTA_LIMITS[plan];
  const key = `quota:${wallet}:${dayKey(now)}`;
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

// Prices in USD per million tokens. Cache read/write are billed at the input rate here
// (rounds the estimate up; conservative).
const INPUT_PER_MTOK = 4;
const OUTPUT_PER_MTOK = 20;

export function usageCostUsd(u: {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}): number {
  const input = u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
  return (input * INPUT_PER_MTOK + u.output_tokens * OUTPUT_PER_MTOK) / 1e6;
}

const budgetKey = (day: string) => `budget:${day}`;

/** Per-analysis cost estimate callers reserve up front (a ceiling, settled to actual afterwards). */
export const MAX_ANALYSIS_COST_USD = 0.5;

export type BudgetReservation = { ok: boolean; reservationMicro: number; dayKey: string };

/** Atomically reserve estUsd against the daily cap: incrBy first, roll back if over. */
export async function reserveBudget(
  kv: KV,
  estUsd: number,
  capUsd: number,
  now: Clock = sysNow,
): Promise<BudgetReservation> {
  if (!Number.isFinite(estUsd) || estUsd < 0) throw new Error('reserveBudget: estUsd must be a finite non-negative number');
  const key = budgetKey(dayKey(now));
  const reservationMicro = Math.ceil(estUsd * 1e6);
  const total = await kv.incrBy(key, reservationMicro, 48 * 3600);
  if (total > Math.round(capUsd * 1e6)) {
    await kv.incrBy(key, -reservationMicro);
    return { ok: false, reservationMicro, dayKey: key };
  }
  return { ok: true, reservationMicro, dayKey: key };
}

/** Adjust the reservation to actual spend on the same day key it was made on. */
export async function settleBudget(kv: KV, reservation: BudgetReservation, actualUsd: number): Promise<void> {
  if (!Number.isFinite(actualUsd) || actualUsd < 0) return; // keep the full reservation
  const delta = Math.ceil(actualUsd * 1e6) - reservation.reservationMicro;
  if (delta !== 0) await kv.incrBy(reservation.dayKey, delta);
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

export async function getPlan(
  kv: KV,
  wallet: string,
  now: Clock = sysNow,
): Promise<{ plan: 'free' | 'pro'; proUntil?: string }> {
  const proUntil = await kv.get<string>(`pro:${wallet}`);
  if (proUntil && Date.parse(proUntil) > now()) return { plan: 'pro', proUntil };
  return { plan: 'free' };
}

// NOTE: read-modify-write, not atomic. The caller must make payment confirmation idempotent
// per tx signature (e.g. kv.set(`tx:${sig}`, 1, { nx: true }) before calling), or a replay extends Pro twice.
export async function grantPro(kv: KV, wallet: string, days = 30, now: Clock = sysNow): Promise<string> {
  const cur = await kv.get<string>(`pro:${wallet}`);
  const base = Math.max(now(), cur ? Date.parse(cur) || 0 : 0);
  const proUntil = new Date(base + days * DAY_MS).toISOString();
  await kv.set(`pro:${wallet}`, proUntil);
  return proUntil;
}
