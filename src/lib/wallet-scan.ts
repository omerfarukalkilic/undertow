import 'server-only';
import { cg } from '@/lib/coingecko/client';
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
const MULTI_BATCH = 30; // tokens/multi address limit
const MAX_TEXT = 64;
const CACHE_TTL_SEC = 900;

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

async function quickOne(mint: string, rpc: RpcLike | undefined): Promise<Cached> {
  try {
    const snap = await collectTokenData(mint, new EvidenceStore(), { quick: true, rpc });
    const signals = snapshotSignals(snap, Date.now());
    const ids = (status: string) => signals.filter((s) => s.status === status).map((s) => s.id);
    const checked = ids('ok');
    return {
      ...empty(mint),
      name: cap(snap.name),
      symbol: cap(snap.symbol),
      // computeLevel only counts 'ok' signals; with none it would report a misleading 'Low'
      level: checked.length ? computeLevel(signals) : null,
      checked,
      notChecked: ids('not_checked'),
      unavailable: ids('unavailable'),
    };
  } catch (err) {
    if (err instanceof UpstreamError && err.kind === 'not_found') return { ...empty(mint), noMarketData: true };
    throw err;
  }
}

/**
 * Free, AI-less wallet check. Cost is bounded: at most 50 tokens (largest balances), one tokens/multi call
 * per 30 mints, collectTokenData({quick}) only for mints CoinGecko knows, 5 at a time, results cached per mint.
 */
export async function quickCheck(
  owner: string,
  deps: { rpc?: RpcLike; kv?: KV } = {},
): Promise<{ items: QuickItem[]; truncated: boolean }> {
  const kv = deps.kv ?? getKV();
  const all = (await getWalletTokenBalances(owner, deps.rpc)).sort((a, b) => b.uiAmount - a.uiAmount);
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

  // which uncached mints does CoinGecko know? Absent ones skip collectTokenData entirely.
  const known = new Map<string, { name: string | null; symbol: string | null }>();
  const batches: string[][] = [];
  for (let i = 0; i < missing.length; i += MULTI_BATCH) batches.push(missing.slice(i, i + MULTI_BATCH));
  const failedBatch = new Set<string>();
  const multi = await mapLimit(batches, CONCURRENCY, (b) => cg.tokensMulti(b));
  multi.forEach((r, i) => {
    if (r.status === 'fulfilled') for (const t of r.value) known.set(t.address, { name: t.name, symbol: t.symbol });
    else for (const m of batches[i]) failedBatch.add(m);
  });

  const toCollect: string[] = [];
  for (const mint of missing) {
    if (failedBatch.has(mint)) results.set(mint, { ...empty(mint), error: true });
    else if (known.has(mint)) toCollect.push(mint);
    else {
      const c = { ...empty(mint), noMarketData: true };
      results.set(mint, c);
      await kv.set(`quick:${mint}`, c, { ttlSec: CACHE_TTL_SEC });
    }
  }

  const collected = await mapLimit(toCollect, CONCURRENCY, (m) => quickOne(m, deps.rpc));
  for (const [i, r] of collected.entries()) {
    const mint = toCollect[i];
    if (r.status === 'fulfilled') {
      const c = { ...r.value, name: r.value.name ?? cap(known.get(mint)?.name), symbol: r.value.symbol ?? cap(known.get(mint)?.symbol) };
      results.set(mint, c);
      await kv.set(`quick:${mint}`, c, { ttlSec: CACHE_TTL_SEC });
    } else {
      results.set(mint, { ...empty(mint), error: true }); // errors are not cached
    }
  }

  const items = balances.map((b): QuickItem => ({ ...(results.get(b.mint) ?? empty(b.mint)), uiAmount: b.uiAmount }));
  // market-data tokens first; Array.sort is stable so the uiAmount-desc order is kept within each group
  items.sort((a, b) => Number(a.noMarketData) - Number(b.noMarketData));
  return { items, truncated };
}
