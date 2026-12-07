import 'server-only';
import type { KV } from '@/lib/store/kv';
import type { Plan } from './store';

// Wallet-started checks (add, open, Check now) fetch market data for tokens that are not cached yet. Sign-in is free,
// so each wallet may fetch at most this many different tokens per UTC day; a token it already fetched today, and any
// token in the shared 15-minute cache, costs nothing. The daily Pro job is not counted (it is capped per run).
export const FETCH_LIMITS: Record<Plan, number> = { free: 10, pro: 40 };
const TTL_SEC = 2 * 86_400;

export class FetchBudgetError extends Error {
  constructor() {
    super('daily fetch limit');
  }
}

/** True when `wallet` may fetch `mint` today: already counted today, or a new token within the plan's limit. */
export async function allowFetch(kv: KV, wallet: string, plan: Plan, mint: string, now: number): Promise<boolean> {
  const day = new Date(now).toISOString().slice(0, 10);
  const seen = `watchfetch:${wallet}:${day}:${mint}`;
  if (!(await kv.set(seen, 1, { ttlSec: TTL_SEC, nx: true }))) return true;
  const n = await kv.incrBy(`watchfetchn:${wallet}:${day}`, 1, TTL_SEC);
  if (n <= FETCH_LIMITS[plan]) return true;
  await kv.del(seen); // refused: not counted as fetched
  return false;
}

/** The check dependency for a wallet-started check. */
export const walletBudget = (kv: KV, wallet: string, plan: Plan, now: () => number = Date.now) => (mint: string) => allowFetch(kv, wallet, plan, mint, now());
