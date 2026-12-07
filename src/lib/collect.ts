import 'server-only';
import { cg } from '@/lib/coingecko/client';
import { mintSide, nameFromPools, orientPoolDetails, orientTrade } from '@/lib/coingecko/orient';
import { pickTopPool } from '@/lib/coingecko/top-pool';
import type { Candle, HolderPoint, Pool, PoolDetails, TokenInfo, TopHolder, Trade } from '@/lib/coingecko/schemas';
import type { EvidenceId, EvidenceStore } from '@/lib/evidence';
import { UpstreamError } from '@/lib/http';
import { getMintInfo, type MintInfo, type RpcLike } from '@/lib/solana/rpc';

/*
 * Evidence path conventions. Each sub-record is added to the EvidenceStore once; the evidence `value`
 * is exactly the parsed object (or `{ items }` for lists) so `store.resolveNumber(id, path)` works
 * with the same field names the snapshot uses. `evidenceId` is stored next to the data, not inside the value.
 *
 *   poolList              value = { items }       the pool list response, recorded even when empty (cites 'no pools found')
 *   pool (one per pool)   value = Pool            e.g. `reserveUsd`, `fdvUsd`, `volumeUsd.h24`, `tx24h.sells`, `priceChange.h24`
 *   info                  value = TokenInfo       e.g. `holders.count`, `holders.distribution.top10`, `gtScore`, `developerHoldingPercent`
 *   topHolders            value = { items }       e.g. `items.0.percentage`, `items.0.amount`
 *   holdersHistory        value = { items }       e.g. `items.0.count`, `items.0.t` (epoch ms); days=7 window (sub-daily points; 'max' is weekly and stale)
 *   trades / devTrades    value = { items }       e.g. `items.0.volumeUsd`, `items.0.t` (epoch ms); kind is from the mint's side
 *   ohlcvHour             value = { items }       e.g. `items.0.close`, `items.0.volumeUsd` (items are newest first; mint price)
 *   poolDetails           value = PoolDetails     e.g. `sellVolumeUsd.h24`, `buyVolumeUsd.h24` (mint's side), `lockedLiquidityPct`
 *   mintInfo              value = MintInfo        e.g. `decimals`, `supply` (string)
 *
 * Lists use `.items.<index>.<field>`; resolveNumber accepts numeric strings (supply) as numbers.
 */

export type Availability = 'ok' | 'plan' | 'not_found' | 'error' | 'skipped';
export const AVAILABILITY_KEYS = [
  'pools',
  'info',
  'topHolders',
  'holdersHistory',
  'trades',
  'ohlcv',
  'mintInfo',
  'poolDetails',
  'devTrades',
] as const;
export type AvailabilityKey = (typeof AVAILABILITY_KEYS)[number];

type Ev = { evidenceId: EvidenceId };
export type PoolSnap = Pool & Ev;
export type InfoSnap = TokenInfo & Ev;
export type MintInfoSnap = MintInfo & Ev;
export type PoolDetailsSnap = PoolDetails & Ev;
export type HoldersSnap = { items: TopHolder[] } & Ev;
export type HistorySnap = { items: HolderPoint[] } & Ev;
export type TradeSnap = Trade;
export type TradesSnap = { items: TradeSnap[] } & Ev;
export type OhlcvSnap = { items: Candle[] } & Ev;

export interface TokenSnapshot {
  mint: string;
  name: string | null;
  symbol: string | null;
  pools: PoolSnap[];
  poolsEvidenceId?: EvidenceId; // pool list response (also recorded when empty)
  info?: InfoSnap;
  topHolders?: HoldersSnap;
  holdersHistory?: HistorySnap;
  trades?: TradesSnap;
  ohlcvHour?: OhlcvSnap;
  poolDetails?: PoolDetailsSnap;
  developer?: { address: string; holdingPct: number | null };
  devTrades?: TradesSnap;
  mintInfo?: MintInfoSnap;
  availability: Record<AvailabilityKey, Availability>;
}

export interface CollectOpts {
  quick?: boolean;
  rpc?: RpcLike; // injected in tests; defaults to SOLANA_RPC_URL
}

const TRADE_OPTS = { tradingPeriod: '1d', maxPages: 4 } as const;
const OHLCV_LIMIT = 1000;

type Settled<T> = PromiseSettledResult<T>;

// Strip URLs from upstream messages before logging: an RPC URL can carry an API key in its query string.
const loggable = (msg: string) => msg.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>').slice(0, 300);

/** Availability of one source; a rejection is logged once here (kind + message, never keys or URLs). */
function statusOf(key: AvailabilityKey, r: Settled<unknown>): Availability {
  if (r.status === 'fulfilled') return 'ok';
  const reason = r.reason;
  const kind = reason instanceof UpstreamError ? reason.kind : 'error';
  // not_found is normal for small tokens (no info, no pools); anything else is an outage, a bad key or a plan limit
  (kind === 'not_found' ? console.warn : console.error)('[collect]', key, kind, loggable(reason instanceof Error ? reason.message : String(reason)));
  if (reason instanceof UpstreamError) {
    if (reason.kind === 'plan') return 'plan';
    if (reason.kind === 'not_found') return 'not_found';
  }
  return 'error';
}

const skipped = (): Record<AvailabilityKey, Availability> =>
  Object.fromEntries(AVAILABILITY_KEYS.map((k) => [k, 'skipped'])) as Record<AvailabilityKey, Availability>;

export async function collectTokenData(mint: string, store: EvidenceStore, opts: CollectOpts = {}): Promise<TokenSnapshot> {
  const quick = opts.quick === true;
  const availability = skipped();
  const never = Promise.resolve(undefined);

  // wave 1: independent sources
  const [poolsR, infoR, mintR, holdersR, historyR] = await Promise.allSettled([
    cg.tokenPools(mint),
    cg.tokenInfo(mint),
    getMintInfo(mint, opts.rpc),
    quick ? never : cg.topHolders(mint),
    quick ? never : cg.holdersChart(mint, '7'),
  ]);

  availability.pools = statusOf('pools', poolsR);
  availability.info = statusOf('info', infoR);
  availability.mintInfo = statusOf('mintInfo', mintR);

  if ([availability.pools, availability.info, availability.mintInfo].every((a) => a === 'not_found')) {
    throw new UpstreamError('not_found', 'Token not found');
  }

  const snap: TokenSnapshot = { mint, name: null, symbol: null, pools: [], availability };

  if (poolsR.status === 'fulfilled') {
    snap.poolsEvidenceId = store.add('coingecko:token_pools', `Pool list ${mint}`, { items: poolsR.value });
    snap.pools = poolsR.value.map((p) => ({ ...p, evidenceId: store.add('coingecko:token_pools', `Pool ${p.name} (${p.address})`, p) }));
  }
  if (infoR.status === 'fulfilled') {
    snap.info = { ...infoR.value, evidenceId: store.add('coingecko:token_info', `Token info ${mint}`, infoR.value) };
    snap.name = infoR.value.name;
    snap.symbol = infoR.value.symbol;
    if (infoR.value.developerAddress) {
      snap.developer = { address: infoR.value.developerAddress, holdingPct: infoR.value.developerHoldingPercent };
    }
  }
  snap.name ??= nameFromPools(snap.pools, mint);
  snap.symbol ??= snap.name;
  if (mintR.status === 'fulfilled') {
    snap.mintInfo = { ...mintR.value, evidenceId: store.add('solana-rpc:getAccountInfo', `Mint account ${mint}`, mintR.value) };
  }

  if (quick) return snap;

  availability.topHolders = statusOf('topHolders', holdersR);
  availability.holdersHistory = statusOf('holdersHistory', historyR);
  if (holdersR.status === 'fulfilled' && holdersR.value) {
    const v = { items: holdersR.value };
    snap.topHolders = { ...v, evidenceId: store.add('coingecko:top_holders', `Top holders ${mint}`, v) };
  }
  if (historyR.status === 'fulfilled' && historyR.value) {
    const v = { items: historyR.value };
    snap.holdersHistory = { ...v, evidenceId: store.add('coingecko:holders_chart', `Holder count history ${mint} (7d)`, v) };
  }

  // wave 2: depend on the main pool (most traded liquidity, see pickTopPool) / the developer address
  const top = pickTopPool(snap.pools);
  const noPool: Availability = availability.pools === 'ok' ? 'not_found' : availability.pools;
  const dev = snap.developer?.address;

  const [tradesR, ohlcvR, detailsR, devR] = await Promise.allSettled([
    // token=mint: candles priced in the mint and trades reported from its side, also when it is the quote token
    top ? cg.poolTrades(top.address, { ...TRADE_OPTS, token: mint }) : never,
    top ? cg.poolOhlcv(top.address, 'hour', OHLCV_LIMIT, mint) : never,
    top ? cg.poolDetails(top.address) : never,
    dev ? cg.walletTrades(dev, { token: mint, maxPages: TRADE_OPTS.maxPages }) : never,
  ]);

  availability.trades = top ? statusOf('trades', tradesR) : noPool;
  availability.ohlcv = top ? statusOf('ohlcv', ohlcvR) : noPool;
  availability.poolDetails = top ? statusOf('poolDetails', detailsR) : noPool;
  availability.devTrades = dev ? statusOf('devTrades', devR) : availability.info === 'ok' ? 'not_found' : availability.info;

  if (top && tradesR.status === 'fulfilled' && tradesR.value) {
    const v = { items: tradesR.value.map((t) => orientTrade(t, mint)) };
    snap.trades = { ...v, evidenceId: store.add('coingecko:pool_trades', `Trades of top pool ${top.address} (1d)`, v) };
  }
  if (top && ohlcvR.status === 'fulfilled' && ohlcvR.value) {
    const v = { items: ohlcvR.value };
    snap.ohlcvHour = { ...v, evidenceId: store.add('coingecko:pool_ohlcv', `Hourly OHLCV of top pool ${top.address}`, v) };
  }
  if (top && detailsR.status === 'fulfilled' && detailsR.value) {
    const d = orientPoolDetails(detailsR.value, mintSide(top, mint));
    snap.poolDetails = { ...d, evidenceId: store.add('coingecko:pool_details', `Pool details ${top.address}`, d) };
  }
  if (dev && devR.status === 'fulfilled' && devR.value) {
    const v = { items: devR.value.map((t) => orientTrade(t, mint)) };
    snap.devTrades = { ...v, evidenceId: store.add('coingecko:wallet_trades', `Developer ${dev} trades of ${mint} (7d)`, v) };
  }
  return snap;
}
