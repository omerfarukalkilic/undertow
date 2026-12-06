import type { Pool, PoolDetails, Trade } from './schemas';

// CoinGecko labels pool trades and buy/sell volumes from the pool's BASE token. The analysed mint can be the quote
// token of its most liquid pool (e.g. OTHER / MINT), where the API's "sell" is a purchase of the mint. Everything
// below re-reads those fields from the mint's side.

/** Re-label a trade from `mint`'s side: sell = the mint was sent, buy = it was received. Trades that do not touch
 *  the mint directly (routed swaps) keep the API label. */
export function orientTrade<T extends Pick<Trade, 'kind' | 'fromToken' | 'toToken'>>(t: T, mint: string): T {
  const kind = t.fromToken === mint ? 'sell' : t.toToken === mint ? 'buy' : t.kind;
  return kind === t.kind ? t : { ...t, kind };
}

/** Which side of `pool` the mint is on; null when the relationships do not say. */
export function mintSide(pool: Pick<Pool, 'baseTokenId' | 'quoteTokenId'>, mint: string): 'base' | 'quote' | null {
  if (pool.baseTokenId === `solana_${mint}`) return 'base';
  if (pool.quoteTokenId === `solana_${mint}`) return 'quote';
  return null;
}

/** Buy/sell volumes from the mint's side: swapped (net negated) when the mint is the quote token. */
export function orientPoolDetails<T extends Pick<PoolDetails, 'buyVolumeUsd' | 'sellVolumeUsd' | 'netBuyVolumeUsd'>>(
  d: T,
  side: 'base' | 'quote' | null,
): T {
  if (side !== 'quote') return d;
  const net = d.netBuyVolumeUsd;
  return {
    ...d,
    buyVolumeUsd: d.sellVolumeUsd,
    sellVolumeUsd: d.buyVolumeUsd,
    netBuyVolumeUsd: net ? (Object.fromEntries(Object.entries(net).map(([k, v]) => [k, typeof v === 'number' ? -v : v])) as typeof net) : net,
  };
}

/** The mint's side of a pool name ("MET / JUP 0.25%" -> "JUP" for JUP), from the first pool whose side is known;
 *  null when none says (a name is not guessed from the wrong side). */
export function nameFromPools(pools: Array<Pick<Pool, 'name' | 'baseTokenId' | 'quoteTokenId'>>, mint: string): string | null {
  for (const p of pools) {
    const side = mintSide(p, mint);
    const parts = p.name.split(' / ');
    if (!side || parts.length !== 2) continue;
    const name = (side === 'base' ? parts[0] : parts[1].replace(/\s+\d+(\.\d+)?%$/, '')).trim();
    if (name) return name;
  }
  return null;
}
