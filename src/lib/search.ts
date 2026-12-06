import 'server-only';
import { isAddress } from '@solana/kit';
import { cg } from '@/lib/coingecko/client';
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
  for (const p of pools) {
    if (!p.baseTokenId?.startsWith(ID_PREFIX)) continue;
    const mint = p.baseTokenId.slice(ID_PREFIX.length);
    if (!mint) continue;
    const base = p.name.split(' / ')[0].trim();
    const cur = byMint.get(mint);
    if (cur) {
      cur.liquidityUsd += p.reserveUsd;
      cur.poolCount += 1;
    } else {
      byMint.set(mint, {
        mint,
        name: base ? cap(base) : null,
        symbol: base ? cap(base) : null,
        liquidityUsd: p.reserveUsd,
        poolCount: 1,
      });
    }
  }
  const out = [...byMint.values()].sort((a, b) => b.liquidityUsd - a.liquidityUsd).slice(0, MAX_RESULTS);
  await kv.set(key, out, { ttlSec: CACHE_TTL_SEC });
  return out;
}
