import type { Pool } from './schemas';

type Sized = Pick<Pool, 'reserveUsd' | 'volumeUsd'>;

/**
 * Pool reserves are spoofable: a pool pairing a token with a worthless one priced by its own creator reports billions
 * and barely trades. Live USDC list (2026-12-07): GRAM / USDC $9.9B reserve, $248K volume, 35 trades a day; the real
 * SOL / USDC $14M reserve, $63M volume. Both helpers below read reserve only together with 24h volume.
 */

// A pool counts toward liquidity when its 24h volume is at least 1% of its reserve. The spoofed USDC pools turned
// over 0.0025% to 0.24% a day; real long-tail pools seen turn over 0.8% to several 100%. Raises the cost of faking
// liquidity (a counted $100K needs $1K of daily volume) without stopping it.
export const MIN_DAILY_TURNOVER = 0.01;

/** False for a pool whose reserve barely trades (see MIN_DAILY_TURNOVER). Unknown volume counts as traded. */
export function isTradedPool(p: Sized): boolean {
  const v = p.volumeUsd?.h24;
  return v === null || v === undefined || p.reserveUsd <= 0 || v >= MIN_DAILY_TURNOVER * p.reserveUsd;
}

/**
 * Traded pools (isTradedPool) first, then by the liquidity that actually trades, min(reserve, 24h volume); ties and
 * missing volume fall back to reserve. Traded first: a spoofed $9B reserve with $250K of volume would otherwise
 * outrank a real $50K pool.
 */
export function rankPools<T extends Sized>(pools: T[]): T[] {
  const traded = (p: T) => Math.min(p.reserveUsd, p.volumeUsd?.h24 ?? 0);
  const counts = (p: T) => (isTradedPool(p) ? 1 : 0);
  return [...pools].sort((a, b) => counts(b) - counts(a) || traded(b) - traded(a) || b.reserveUsd - a.reserveUsd);
}

/** The pool the analysis reads trades, candles and details from. */
export function pickTopPool<T extends Sized>(pools: T[]): T | undefined {
  return rankPools(pools)[0];
}

/** Total reserve of the traded pools, and what was left out. */
export function countedLiquidity(pools: Sized[]): { usd: number; counted: number; leftOut: number; leftOutUsd: number } {
  const traded = pools.filter(isTradedPool);
  const sum = (ps: Sized[]) => ps.reduce((s, p) => s + p.reserveUsd, 0);
  return { usd: sum(traded), counted: traded.length, leftOut: pools.length - traded.length, leftOutUsd: sum(pools) - sum(traded) };
}
