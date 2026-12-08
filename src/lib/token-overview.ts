import 'server-only';
import { cg } from '@/lib/coingecko/client';
import { mintSide, nameFromPools } from '@/lib/coingecko/orient';
import type { Candle, Pool, TokenHeader } from '@/lib/coingecko/schemas';
import { countedLiquidity, pickTopPool } from '@/lib/coingecko/top-pool';
import { UpstreamError } from '@/lib/http';
import { safeImageUrl } from '@/lib/markets';
import { getKV, type KV } from '@/lib/store/kv';

/*
 * The token page before any analysis: market numbers and a price chart, straight from CoinGecko, no AI and no
 * risk level. Free to view (no sign-in, no quota); cached briefly in KV so a busy token costs a few API calls a minute.
 */

export const RANGES = {
  '1d': { label: '24H', timeframe: 'minute', aggregate: 15, limit: 96, unit: '15-minute', ttlSec: 60 },
  '7d': { label: '7D', timeframe: 'hour', aggregate: 1, limit: 168, unit: 'hourly', ttlSec: 300 },
  '30d': { label: '30D', timeframe: 'hour', aggregate: 4, limit: 180, unit: '4-hour', ttlSec: 300 },
} as const;
export type ChartRange = keyof typeof RANGES;
export const DEFAULT_RANGE: ChartRange = '1d';

export function parseRange(v: unknown): ChartRange {
  return typeof v === 'string' && Object.hasOwn(RANGES, v) ? (v as ChartRange) : DEFAULT_RANGE;
}

const HEADER_TTL_SEC = 60;
// a header built while one source failed (not "not found") is kept only briefly
const DEGRADED_TTL_SEC = 10;

/** Called before any CoinGecko call (cache misses only); false = refuse. The page passes a per-IP rate limit. */
export type UpstreamGate = () => Promise<boolean>;
export class OverviewRateLimited extends Error {
  constructor() {
    super('overview rate limited');
    this.name = 'OverviewRateLimited';
  }
}
const pass: UpstreamGate = async () => true;
const MAX_TEXT = 64;

export interface OverviewPool {
  address: string;
  name: string;
  dexId: string | null;
  createdAt: string | null;
  /** 24h change of the mint's price; null when the mint is the pool's quote token (the API reports the base side) */
  change24h: number | null;
  /** from the mint's side: a "buy" received the mint */
  buys24h: number | null;
  sells24h: number | null;
}

export interface OverviewHeader {
  mint: string;
  name: string | null;
  symbol: string | null;
  imageUrl: string | null;
  priceUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  /** reserve of the pools that actually trade (same rule as the analysis) */
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  poolCount: number;
  pool: OverviewPool | null;
  fetchedAt: string;
}

export interface OverviewChart {
  range: ChartRange;
  pool: string;
  /** oldest first, priced in USD per mint token */
  candles: Candle[];
  fetchedAt: string;
}

const cap = (s: string | null | undefined) => (s ? s.slice(0, MAX_TEXT) : null);
const notFound = (r: PromiseSettledResult<unknown>) => r.status === 'rejected' && r.reason instanceof UpstreamError && r.reason.kind === 'not_found';

function poolView(p: Pool, mint: string): OverviewPool {
  const side = mintSide(p, mint);
  const tx = p.tx24h;
  return {
    address: p.address,
    name: p.name.slice(0, 120),
    dexId: p.dexId,
    createdAt: p.poolCreatedAt,
    change24h: side === 'base' ? (p.priceChange?.h24 ?? null) : null,
    buys24h: tx ? (side === 'quote' ? tx.sells : tx.buys) : null,
    sells24h: tx ? (side === 'quote' ? tx.buys : tx.sells) : null,
  };
}

/** Pure: the header from what CoinGecko returned. Null when it knows nothing about the mint. */
export function buildHeader(mint: string, summary: TokenHeader | null, pools: Pool[] | null, fetchedAt: string): OverviewHeader | null {
  if (!summary && !pools?.length) return null;
  const top = pools?.length ? pickTopPool(pools) : undefined;
  const fallbackName = pools?.length ? nameFromPools(pools, mint) : null;
  const topSide = top ? mintSide(top, mint) : null;
  return {
    mint,
    name: cap(summary?.name ?? fallbackName),
    symbol: cap(summary?.symbol ?? fallbackName),
    imageUrl: safeImageUrl(summary?.imageUrl),
    priceUsd: summary?.priceUsd ?? (topSide === 'base' ? (top?.basePriceUsd ?? null) : null),
    fdvUsd: summary?.fdvUsd ?? null,
    marketCapUsd: summary?.marketCapUsd ?? null,
    liquidityUsd: pools?.length ? countedLiquidity(pools).usd : (summary?.totalReserveUsd ?? null),
    volume24hUsd: summary?.volume24hUsd ?? null,
    poolCount: pools?.length ?? 0,
    pool: top ? poolView(top, mint) : null,
    fetchedAt,
  };
}

/** Header numbers; null when CoinGecko has no record of the mint. Throws when CoinGecko could not be reached. */
export async function overviewHeader(mint: string, kv: KV = getKV(), now: () => number = Date.now, gate: UpstreamGate = pass): Promise<OverviewHeader | null> {
  const key = `overview:${mint}`;
  const hit = await kv.get<OverviewHeader | { none: true }>(key).catch(() => null);
  if (hit) return 'none' in hit ? null : hit;
  if (!(await gate())) throw new OverviewRateLimited();
  const [summaryR, poolsR] = await Promise.allSettled([cg.tokenSummary(mint), cg.tokenPools(mint)]);
  const summary = summaryR.status === 'fulfilled' ? summaryR.value : null;
  const pools = poolsR.status === 'fulfilled' ? poolsR.value : null;
  if (!summary && !pools) {
    // both unknown is an answer (cache it); anything else is an outage
    if (notFound(summaryR) && notFound(poolsR)) {
      await kv.set(key, { none: true }, { ttlSec: HEADER_TTL_SEC }).catch(() => {});
      return null;
    }
    throw summaryR.status === 'rejected' ? summaryR.reason : new Error('token overview unavailable');
  }
  const header = buildHeader(mint, summary, pools, new Date(now()).toISOString());
  const degraded = [summaryR, poolsR].some((r) => r.status === 'rejected' && !notFound(r));
  await kv.set(key, header ?? { none: true }, { ttlSec: degraded ? DEGRADED_TTL_SEC : HEADER_TTL_SEC }).catch(() => {});
  return header;
}

/** Candles of the mint's top pool for one range, oldest first. */
export async function overviewChart(
  mint: string,
  pool: string,
  range: ChartRange,
  kv: KV = getKV(),
  now: () => number = Date.now,
  gate: UpstreamGate = pass,
): Promise<OverviewChart> {
  const r = RANGES[range];
  const key = `chart:${mint}:${pool}:${range}`;
  const hit = await kv.get<OverviewChart>(key).catch(() => null);
  if (hit) return hit;
  if (!(await gate())) throw new OverviewRateLimited();
  // token=mint: priced in the mint, also when it is the quote token
  const items = await cg.poolOhlcv(pool, r.timeframe, r.limit, mint, r.aggregate);
  const candles = items.filter((c) => [c.open, c.high, c.low, c.close].every((v) => Number.isFinite(v) && v > 0)).sort((a, b) => a.t - b.t);
  const chart: OverviewChart = { range, pool, candles, fetchedAt: new Date(now()).toISOString() };
  await kv.set(key, chart, { ttlSec: r.ttlSec }).catch(() => {});
  return chart;
}
