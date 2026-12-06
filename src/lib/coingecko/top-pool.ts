import type { Pool } from './schemas';

/**
 * The pool the analysis reads trades, candles and details from: the most liquidity that actually trades,
 * min(reserve, 24h volume). Reserve alone is spoofable: a pool pairing the mint with a worthless token priced
 * by its own creator reports billions in reserve and almost no trades (seen on USDC: GRAM / USDC, $9.9B reserve,
 * 35 trades a day, against SOL / USDC, $14M reserve and $63M volume). Ties and pools without volume data fall
 * back to reserve, so a token whose pools report no volume keeps the old choice.
 */
export function pickTopPool<T extends Pick<Pool, 'reserveUsd' | 'volumeUsd'>>(pools: T[]): T | undefined {
  const traded = (p: T) => Math.min(p.reserveUsd, p.volumeUsd?.h24 ?? 0);
  return [...pools].sort((a, b) => traded(b) - traded(a) || b.reserveUsd - a.reserveUsd)[0];
}
