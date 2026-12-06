import 'server-only';
import { collectTokenData } from '@/lib/collect';
import { EvidenceStore } from '@/lib/evidence';
import { UpstreamError } from '@/lib/http';
import { computeLevel } from '@/lib/signals/level';
import { snapshotSignals } from '@/lib/signals/snapshot';
import type { RiskLevel, SignalId } from '@/lib/signals/types';
import { getWalletTokenBalances, type RpcLike } from '@/lib/solana/rpc';
import { getKV, type KV } from '@/lib/store/kv';

export const MAX_TOKENS = 50;
export const CONCURRENCY = 5;
const MAX_TEXT = 64;
const CACHE_TTL_SEC = 900;
const NO_MARKET_TTL_SEC = 120; // short: a fresh listing should show up soon

export interface QuickItem {
  mint: string;
  uiAmount: number;
  name?: string;
  symbol?: string;
  level: RiskLevel | null;
  /** Signals evaluated with status 'ok'. */
  checked: SignalId[];
  /** Signals not evaluated in quick mode. */
  notChecked: SignalId[];
  /** Signals attempted but the data source failed or lacks the data. */
  unavailable: SignalId[];
  noMarketData: boolean;
  /** Critical quick signals (mint/freeze authority) missing: no confident level is shown. */
  partial?: true;
  error?: true;
}

type Cached = Omit<QuickItem, 'uiAmount'>;

const cap = (s: string | null | undefined) => (s ? s.slice(0, MAX_TEXT) : undefined);
const empty = (mint: string): Cached => ({
  mint,
  level: null,
  checked: [],
  notChecked: [],
  unavailable: [],
  noMarketData: false,
});

/** Runs `fn` over `items` with at most `limit` calls in flight; never rejects (allSettled semantics). */
async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = { status: 'fulfilled', value: await fn(items[i]) };
      } catch (reason) {
        out[i] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const CRITICAL: SignalId[] = ['mint_authority', 'freeze_authority'];

/** `cacheable` is false for partial data (a source errored/plan-gated or a signal is unavailable). */
async function quickOne(mint: string, rpc: RpcLike | undefined): Promise<{ item: Cached; cacheable: boolean }> {
  try {
    const snap = await collectTokenData(mint, new EvidenceStore(), { quick: true, rpc });
    const signals = snapshotSignals(snap, Date.now());
    const ids = (status: string) => signals.filter((s) => s.status === status).map((s) => s.id);
    const checked = ids('ok');
    const unavailable = ids('unavailable');
    const partial = CRITICAL.some((id) => !checked.includes(id));
    const degraded = Object.values(snap.availability).some((a) => a === 'error' || a === 'plan');
    const item: Cached = {
      ...empty(mint),
      name: cap(snap.name),
      symbol: cap(snap.symbol),
      // never a confident level without the authority signals; computeLevel also says 'Low' on no data
      level: partial || !checked.length ? null : computeLevel(signals),
      checked,
      notChecked: ids('not_checked'),
      unavailable,
      ...(partial ? { partial: true as const } : {}),
    };
    return { item, cacheable: !degraded && unavailable.length === 0 };
  } catch (err) {
    if (err instanceof UpstreamError && err.kind === 'not_found') {
      return { item: { ...empty(mint), noMarketData: true }, cacheable: true };
    }
    throw err;
  }
}

/**
 * Free, AI-less wallet check. Cost is bounded: at most 50 tokens (largest balances),
 * collectTokenData({quick}) per mint, 5 at a time, complete results cached per mint.
 */
export async function quickCheck(
  owner: string,
  deps: { rpc?: RpcLike; kv?: KV } = {},
): Promise<{ items: QuickItem[]; truncated: boolean }> {
  const kv = deps.kv ?? getKV();
  // rpc.ts returns one row per token account: merge by mint before capping
  const sums = new Map<string, number>();
  for (const b of await getWalletTokenBalances(owner, deps.rpc)) sums.set(b.mint, (sums.get(b.mint) ?? 0) + b.uiAmount);
  const all = [...sums].map(([mint, uiAmount]) => ({ mint, uiAmount })).sort((a, b) => b.uiAmount - a.uiAmount);
  const truncated = all.length > MAX_TOKENS;
  const balances = all.slice(0, MAX_TOKENS);

  const results = new Map<string, Cached>();
  const missing: string[] = [];
  await Promise.all(
    balances.map(async (b) => {
      const hit = await kv.get<Cached>(`quick:${b.mint}`);
      if (hit) results.set(b.mint, hit);
      else missing.push(b.mint);
    }),
  );

  // CoinGecko tokens/multi silently drops some tokens, so absence there proves nothing:
  // every mint goes through the quick collect and only its not_found marks noMarketData.
  const collected = await mapLimit(missing, CONCURRENCY, (m) => quickOne(m, deps.rpc));
  for (const [i, r] of collected.entries()) {
    const mint = missing[i];
    if (r.status === 'fulfilled') {
      results.set(mint, r.value.item);
      if (r.value.cacheable) {
        await kv.set(`quick:${mint}`, r.value.item, { ttlSec: r.value.item.noMarketData ? NO_MARKET_TTL_SEC : CACHE_TTL_SEC });
      }
    } else {
      results.set(mint, { ...empty(mint), error: true }); // errors are not cached
    }
  }

  const items = balances.map((b): QuickItem => ({ ...(results.get(b.mint) ?? empty(b.mint)), uiAmount: b.uiAmount }));
  // market-data tokens first; Array.sort is stable so the uiAmount-desc order is kept within each group
  items.sort((a, b) => Number(a.noMarketData) - Number(b.noMarketData));
  return { items, truncated };
}
