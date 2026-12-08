import 'server-only';
import type { ZodType } from 'zod';
import { getEnv } from '@/lib/env';
import { fetchJson } from '@/lib/http';
import {
  holdersChartResponse,
  infoResponse,
  ohlcvResponse,
  tokenSummaryResponse,
  poolDetailsResponse,
  poolsResponse,
  tokensMultiResponse,
  topHoldersResponse,
  tradesPage,
  type Trade,
} from './schemas';

const N = '/onchain/networks/solana';
const PAGE_SIZE = 300;
const DEFAULT_MAX_PAGES = 4; // caps one analysis at <= 1200 trades

// `token` (base | quote | address) picks the side trades and candles are reported for; default base.
type TradeOpts = { tradingPeriod?: '1d' | '7d'; maxPages?: number; token?: string };
// Wallet trades have no trading_period (docs: omitting from/to = last 7 days); `token` filters to one mint.
type WalletTradeOpts = { token?: string; maxPages?: number };

function get<T>(path: string, schema: ZodType<T>, params?: Record<string, string | number | undefined>): Promise<T> {
  const env = getEnv();
  const demo = env.COINGECKO_API_PLAN === 'demo';
  const base = demo ? 'https://api.coingecko.com/api/v3' : 'https://pro-api.coingecko.com/api/v3';
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined) qs.set(k, String(v));
  const q = qs.toString();
  return fetchJson(`${base}${path}${q ? `?${q}` : ''}`, {
    headers: { accept: 'application/json', [demo ? 'x-cg-demo-api-key' : 'x-cg-pro-api-key']: env.COINGECKO_API_KEY },
    schema,
  });
}

const e = encodeURIComponent;

// Cursor paging: response `meta.next_cursor` (null when exhausted) is passed back as `cursor`.
async function pagedTrades(path: string, opts: TradeOpts = {}): Promise<Trade[]> {
  const { tradingPeriod, token, maxPages = DEFAULT_MAX_PAGES } = opts;
  const out: Trade[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const page = await get(path, tradesPage, { trading_period: tradingPeriod, token, per_page: PAGE_SIZE, cursor });
    out.push(...page.trades);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return out;
}

export const cg = {
  tokenPools: (mint: string) => get(`${N}/tokens/${e(mint)}/pools`, poolsResponse),
  tokenInfo: (mint: string) => get(`${N}/tokens/${e(mint)}/info`, infoResponse),
  topHolders: (mint: string, opts?: { pnl?: boolean }) =>
    get(`${N}/tokens/${e(mint)}/top_holders`, topHoldersResponse, {
      holders: 40,
      include_pnl_details: opts?.pnl ? 'true' : undefined,
    }),
  holdersChart: (mint: string, days: '7' | '30' | 'max') =>
    get(`${N}/tokens/${e(mint)}/holders_chart`, holdersChartResponse, { days }),
  poolDetails: (pool: string) =>
    get(`${N}/pools/${e(pool)}`, poolDetailsResponse, { include_volume_breakdown: 'true', include_composition: 'true' }),
  poolTrades: (pool: string, opts?: TradeOpts) => pagedTrades(`${N}/pools/${e(pool)}/trades`, opts),
  tokenTrades: (mint: string, opts?: TradeOpts) => pagedTrades(`${N}/tokens/${e(mint)}/trades`, opts),
  walletTrades: (address: string, opts?: WalletTradeOpts) => pagedTrades(`${N}/wallets/${e(address)}/trades`, opts),
  // aggregate: minute 1|5|15, hour 1|4|12, day 1 (API default 1)
  poolOhlcv: (pool: string, timeframe: 'minute' | 'hour' | 'day', limit: number, token?: string, aggregate?: number) =>
    get(`${N}/pools/${e(pool)}/ohlcv/${timeframe}`, ohlcvResponse, { limit, token, aggregate }),
  tokenSummary: (mint: string) => get(`${N}/tokens/${e(mint)}`, tokenSummaryResponse),
  // Markets page: up to 20 pools each, base token attributes included
  trendingPools: (page = 1) => get(`${N}/trending_pools`, poolsResponse, { include: 'base_token', duration: '24h', page }),
  newPools: (page = 1) => get(`${N}/new_pools`, poolsResponse, { include: 'base_token', page }),
  searchPools: (query: string) => get('/onchain/search/pools', poolsResponse, { query, network: 'solana', include: 'base_token' }),
  tokensMulti: (mints: string[]) => get(`${N}/tokens/multi/${e(mints.join(','))}`, tokensMultiResponse),
};
