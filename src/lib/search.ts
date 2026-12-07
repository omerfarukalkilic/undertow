import 'server-only';
import { isAddress } from '@solana/kit';
import { cg } from '@/lib/coingecko/client';
import { isTradedPool, rankPools } from '@/lib/coingecko/top-pool';
import { getKV, type KV } from '@/lib/store/kv';

export interface SearchResult {
  mint: string;
  name: string | null;
  symbol: string | null;
  liquidityUsd: number;
  poolCount: number;
}

const MAX_RESULTS = 10;
const MAX_TEXT = 64;
const CACHE_TTL_SEC = 300;
const ID_PREFIX = 'solana_';
// wSOL, USDC, USDT: appear as base tokens of unrelated queries; only listed when the query names them
export const QUOTE_MINTS: ReadonlySet<string> = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
]);

// Names come from third parties (anyone can create a pool): data only, length-capped.
const cap = (s: string) => s.slice(0, MAX_TEXT);

/**
 * Search pools and group them by BASE token only (quote tokens such as SOL/USDC never become results).
 * Never picks a token for the caller: same-symbol tokens from different mints are separate results.
 * The query is expected to be trimmed and length-validated by the caller.
 */
export async function searchTokens(query: string, kv: KV = getKV()): Promise<SearchResult[]> {
  if (isAddress(query)) return [{ mint: query, name: null, symbol: null, liquidityUsd: 0, poolCount: 0 }];

  const key = `search:${query.toLowerCase()}`;
  const cached = await kv.get<SearchResult[]>(key);
  if (cached) return cached;

  const pools = await cg.searchPools(query);
  const byMint = new Map<string, SearchResult>();
  // most traded liquidity first (rankPools): a token is named by its main pool, never by a spoofed reserve
  for (const p of rankPools(pools)) {
    if (!p.baseTokenId?.startsWith(ID_PREFIX)) continue;
    const mint = p.baseTokenId.slice(ID_PREFIX.length);
    if (!mint) continue;
    const parsed = p.name.split(' / ')[0].trim() || null;
    const name = p.baseToken?.name ?? parsed;
    const symbol = p.baseToken?.symbol ?? parsed;
    const cur = byMint.get(mint);
    if (!cur) {
      byMint.set(mint, {
        mint,
        name: name ? cap(name) : null,
        symbol: symbol ? cap(symbol) : null,
        liquidityUsd: isTradedPool(p) ? p.reserveUsd : 0,
        poolCount: 1,
      });
      continue;
    }
    // spoofed reserves that barely trade do not count, so an impersonator cannot buy the top spot
    if (isTradedPool(p)) cur.liquidityUsd += p.reserveUsd;
    cur.poolCount += 1;
  }
  const q = query.toLowerCase();
  const matches = (r: SearchResult) => [r.name, r.symbol].some((t) => t?.toLowerCase().includes(q));
  const out = [...byMint.values()]
    .filter((r) => !QUOTE_MINTS.has(r.mint) || matches(r))
    .map((r) => ({ mint: r.mint, name: r.name, symbol: r.symbol, liquidityUsd: r.liquidityUsd, poolCount: r.poolCount }))
    .sort((a, b) => b.liquidityUsd - a.liquidityUsd)
    .slice(0, MAX_RESULTS);
  await kv.set(key, out, { ttlSec: CACHE_TTL_SEC });
  return out;
}
