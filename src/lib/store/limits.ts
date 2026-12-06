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
): Promise<{ ok: boolean; used: number; limit: number }> {
  const limit = QUOTA_LIMITS[plan];
  const key = `quota:${wallet}:${dayKey(now)}`;
  const used = await kv.incrBy(key, 1, 48 * 3600);
  if (used > limit) {
    await kv.incrBy(key, -1);
    return { ok: false, used: limit, limit };
  }
  return { ok: true, used, limit };
}

export async function refundQuota(kv: KV, wallet: string, now: Clock = sysNow): Promise<void> {
  await kv.incrBy(`quota:${wallet}:${dayKey(now)}`, -1);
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

const budgetKey = (now: Clock) => `budget:${dayKey(now)}`;

export async function recordSpend(kv: KV, usd: number, now: Clock = sysNow): Promise<void> {
  await kv.incrBy(budgetKey(now), Math.ceil(usd * 1e6), 48 * 3600);
}

export async function budgetAvailable(kv: KV, capUsd: number, now: Clock = sysNow): Promise<boolean> {
  const micro = (await kv.get<number>(budgetKey(now))) ?? 0;
  return micro < Math.round(capUsd * 1e6);
}

const REPORT_TTL_SEC = 900;

export async function getCachedReport<T>(kv: KV, mint: string): Promise<T | null> {
  return kv.get<T>(`report:${mint}`);
}

export async function setCachedReport(kv: KV, mint: string, value: unknown): Promise<void> {
  await kv.set(`report:${mint}`, value, { ttlSec: REPORT_TTL_SEC });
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

export async function grantPro(kv: KV, wallet: string, days = 30, now: Clock = sysNow): Promise<string> {
  const cur = await kv.get<string>(`pro:${wallet}`);
  const base = Math.max(now(), cur ? Date.parse(cur) || 0 : 0);
  const proUntil = new Date(base + days * DAY_MS).toISOString();
  await kv.set(`pro:${wallet}`, proUntil);
  return proUntil;
}
