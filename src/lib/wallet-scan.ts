import 'server-only';
import { cg } from '@/lib/coingecko/client';
import { collectTokenData } from '@/lib/collect';
import { EvidenceStore } from '@/lib/evidence';
import { UpstreamError } from '@/lib/http';
import { levelWhy, type LevelWhy } from '@/lib/signals/level';
import { snapshotSignals } from '@/lib/signals/snapshot';
import type { RiskLevel, Signal, SignalId } from '@/lib/signals/types';
import { getMintInfos, getWalletTokenBalances, type MintAuthorities, type RpcLike } from '@/lib/solana/rpc';
import { getKV, type KV } from '@/lib/store/kv';
import { mapLimit } from '@/lib/map-limit';

export const MAX_TOKENS = 50;
// balances looked up for a market before the cap: airdropped spam with huge amounts cannot push real holdings out
export const MAX_LOOKUP = 210; // 7 tokens/multi calls
export const CONCURRENCY = 5;
const MAX_TEXT = 64;
const MULTI_BATCH = 30; // tokens/multi address limit
const CACHE_TTL_SEC = 900;
const NO_MARKET_TTL_SEC = 300; // short: new listings should show up soon
const PARTIAL_TTL_SEC = 60; // partial/degraded/error: short, but still stops per-scan refetch amplification

export type AuthorityState = 'open' | 'revoked' | 'unknown';
export interface Authority {
  mint: AuthorityState;
  freeze: AuthorityState;
}
const UNKNOWN: Authority = { mint: 'unknown', freeze: 'unknown' };
const isUnknown = (a: Authority) => a.mint === 'unknown' || a.freeze === 'unknown';
const fromInfo = (i: MintAuthorities | null | undefined): Authority =>
  i
    ? { mint: i.mintAuthority ? 'open' : 'revoked', freeze: i.freezeAuthority ? 'open' : 'revoked' }
    : UNKNOWN;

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
  /** Mint/freeze authority state; also filled for tokens without market data (spam: freeze risk). */
  authority: Authority;
  /** Critical quick signals (mint/freeze authority) missing: no confident level is shown. */
  partial?: true;
  error?: true;
  /** When the Markets quick check ran (ISO); the per-mint cache can make it up to 15 min old. */
  checkedAt?: string;
  /** the rule and signals behind `level` (absent on items cached before it existed) */
  why?: Pick<LevelWhy, 'rule' | 'drivers'>;
}

type Cached = Omit<QuickItem, 'uiAmount'>;
/** A quick (AI-less) check of one token, as cached per mint. */
export type QuickResult = Cached;

const cap = (s: string | null | undefined) => (s ? s.slice(0, MAX_TEXT) : undefined);
const empty = (mint: string): Cached => ({
  mint,
  level: null,
  checked: [],
  notChecked: [],
  unavailable: [],
  noMarketData: false,
  authority: UNKNOWN,
});

const noMarket = (mint: string, authority: Authority): Cached => ({ ...empty(mint), noMarketData: true, authority });
const noMarketTtl = (a: Authority) => (isUnknown(a) ? PARTIAL_TTL_SEC : NO_MARKET_TTL_SEC);
const authorityOf = (signals: Signal[]): Authority => {
  const of = (id: SignalId): AuthorityState => {
    const s = signals.find((x) => x.id === id);
    return s?.status === 'ok' ? (s.value === true ? 'open' : s.value === false ? 'revoked' : 'unknown') : 'unknown';
  };
  return { mint: of('mint_authority'), freeze: of('freeze_authority') };
};

// same as the report's rated rule (report-state.ts): without the pool list a level would read the missing market as Low
const CRITICAL: SignalId[] = ['mint_authority', 'freeze_authority', 'liquidity'];

/** `ttlSec` is 900 for complete results (incl. noMarketData) and 60 for partial/degraded ones. */
async function quickOne(mint: string, rpc: RpcLike | undefined): Promise<{ item: Cached; ttlSec: number }> {
  try {
    const snap = await collectTokenData(mint, new EvidenceStore(), { quick: true, rpc });
    // spam/airdrop tokens: a mint account exists but CoinGecko knows nothing about them
    if (snap.availability.pools === 'not_found' && snap.availability.info === 'not_found') {
      const a = snap.availability.mintInfo === 'ok' ? fromInfo(snap.mintInfo) : UNKNOWN;
      return { item: noMarket(mint, a), ttlSec: noMarketTtl(a) };
    }
    const signals = snapshotSignals(snap, Date.now());
    const ids = (status: string) => signals.filter((s) => s.status === status).map((s) => s.id);
    const checked = ids('ok');
    const unavailable = ids('unavailable');
    const partial = CRITICAL.some((id) => !checked.includes(id));
    const degraded = Object.values(snap.availability).some((a) => a === 'error' || a === 'plan');
    const why = partial || !checked.length ? null : levelWhy(signals);
    const item: Cached = {
      ...empty(mint),
      name: cap(snap.name),
      symbol: cap(snap.symbol),
      // never a confident level without the authority and liquidity signals; levelWhy also says 'Low' on no data
      level: why ? why.level : null,
      ...(why ? { why: { rule: why.rule, drivers: why.drivers } } : {}),
      authority: authorityOf(signals),
      checked,
      notChecked: ids('not_checked'),
      unavailable,
      ...(partial ? { partial: true as const } : {}),
    };
    return { item, ttlSec: degraded || partial || unavailable.length > 0 ? PARTIAL_TTL_SEC : CACHE_TTL_SEC };
  } catch (err) {
    if (err instanceof UpstreamError && err.kind === 'not_found') {
      return { item: noMarket(mint, UNKNOWN), ttlSec: PARTIAL_TTL_SEC };
    }
    throw err;
  }
}

/**
 * Free, AI-less wallet check. Cost is bounded: the 210 largest balances are looked up (7 tokens/multi calls), at most
 * 50 tokens are shown (those with a market first),
 * one tokens/multi call per 30 mints, collectTokenData({quick}) for mints it knows, 5 at a time, every result cached per mint.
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
  const candidates = all.slice(0, MAX_LOOKUP);

  const results = new Map<string, Cached>();
  const missing: string[] = [];
  await Promise.all(
    candidates.map(async (b) => {
      const hit = await kv.get<Cached>(`quick:${b.mint}`);
      // entries cached before authority existed (pre-7aa3f70) lack it: normalise instead of crashing readers
      if (hit) results.set(b.mint, { ...hit, authority: hit.authority ?? UNKNOWN });
      else missing.push(b.mint);
    }),
  );

  // tokens/multi returns every token GeckoTerminal knows: absent mints have no market data and skip collect.
  // A failed batch proves nothing: its mints fall through to collect (and nothing is cached for the failure).
  const known = new Set<string>();
  const batches: string[][] = [];
  for (let i = 0; i < missing.length; i += MULTI_BATCH) batches.push(missing.slice(i, i + MULTI_BATCH));
  const failed = new Set<string>();
  const multi = await mapLimit(batches, CONCURRENCY, (b) => cg.tokensMulti(b));
  multi.forEach((r, i) => {
    if (r.status === 'fulfilled') for (const t of r.value) known.add(t.address);
    else for (const m of batches[i]) failed.add(m);
  });

  // the cap keeps tokens with a market first (largest balance first within each group), then fills with the rest
  const hasMarket = (mint: string) => {
    const hit = results.get(mint);
    return hit ? !hit.noMarketData : known.has(mint) || failed.has(mint);
  };
  const balances = [...candidates.filter((b) => hasMarket(b.mint)), ...candidates.filter((b) => !hasMarket(b.mint))]
    .slice(0, MAX_TOKENS)
    .sort((a, b) => b.uiAmount - a.uiAmount);
  const shown = new Set(balances.map((b) => b.mint));
  const truncated = all.length > MAX_TOKENS;

  const toCollect: string[] = [];
  const absent: string[] = [];
  for (const mint of missing) {
    if (!shown.has(mint)) continue; // looked up only to choose what to show
    if (failed.has(mint) || known.has(mint)) toCollect.push(mint);
    else absent.push(mint);
  }
  if (absent.length) {
    // one batched RPC for all absent mints: spam tokens are where a live freeze authority matters most
    let infos: Map<string, MintAuthorities | null> | null = null;
    try {
      infos = await getMintInfos(absent, deps.rpc);
    } catch {
      infos = null; // RPC failure: authority unknown, item still returned
    }
    for (const mint of absent) {
      const a = infos ? fromInfo(infos.get(mint)) : UNKNOWN;
      const c = noMarket(mint, a);
      results.set(mint, c);
      await kv.set(`quick:${mint}`, c, { ttlSec: noMarketTtl(a) });
    }
  }

  const collected = await mapLimit(toCollect, CONCURRENCY, (m) => quickOne(m, deps.rpc));
  for (const [i, r] of collected.entries()) {
    const mint = toCollect[i];
    const item = r.status === 'fulfilled' ? r.value.item : { ...empty(mint), error: true as const };
    results.set(mint, item);
    await kv.set(`quick:${mint}`, item, { ttlSec: r.status === 'fulfilled' ? r.value.ttlSec : PARTIAL_TTL_SEC });
  }

  const items = balances.map((b): QuickItem => ({ ...(results.get(b.mint) ?? empty(b.mint)), uiAmount: b.uiAmount }));
  // market-data tokens first; Array.sort is stable so the uiAmount-desc order is kept within each group
  items.sort((a, b) => Number(a.noMarketData) - Number(b.noMarketData));
  return { items, truncated };
}

/**
 * Quick checks for mints known to have a market (the Markets list): the same per-mint cache and collect as
 * quickCheck, 5 at a time. A failed check is returned (and briefly cached) as an error item, never thrown.
 */
export async function quickResults(mints: string[], deps: { rpc?: RpcLike; kv?: KV } = {}): Promise<Map<string, QuickResult>> {
  const kv = deps.kv ?? getKV();
  const out = new Map<string, QuickResult>();
  const missing: string[] = [];
  await Promise.all(
    mints.map(async (mint) => {
      const hit = await kv.get<Cached>(`quick:${mint}`).catch(() => null);
      if (hit) out.set(mint, { ...hit, authority: hit.authority ?? UNKNOWN });
      else missing.push(mint);
    }),
  );
  const collected = await mapLimit(missing, CONCURRENCY, (m) => quickOne(m, deps.rpc));
  for (const [i, r] of collected.entries()) {
    const mint = missing[i];
    const item = { ...(r.status === 'fulfilled' ? r.value.item : { ...empty(mint), error: true as const }), checkedAt: new Date().toISOString() };
    out.set(mint, item);
    await kv.set(`quick:${mint}`, item, { ttlSec: r.status === 'fulfilled' ? r.value.ttlSec : PARTIAL_TTL_SEC }).catch(() => {});
  }
  return out;
}
