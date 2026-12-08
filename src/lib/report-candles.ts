import type { Candle } from '@/lib/coingecko/schemas';
import type { Evidence } from '@/lib/evidence';

const HOUR = 3_600_000;

/** The top pool's hourly candles a report was written from, inside the `hours` before `end`, oldest first. Broken rows are dropped. */
export function reportCandles(evidence: Evidence[], end: number, hours = 168): Candle[] {
  const value = evidence.find((e) => e.source === 'coingecko:pool_ohlcv' && e.label.startsWith('Hourly OHLCV of top pool '))?.value;
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items)) return [];
  return (value.items as Array<Partial<Candle>>)
    .filter((p): p is Candle => !!p && Number.isFinite(p.t) && p.t! <= end && p.t! > end - hours * HOUR &&
      [p.open, p.high, p.low, p.close].every((v) => Number.isFinite(v) && v! > 0) && Number.isFinite(p.volumeUsd) && p.volumeUsd! >= 0)
    .sort((a, b) => a.t - b.t);
}

/** The largest fall of the close from an earlier, higher close, in percent (≤ 0). */
export function maxDrop(candles: Candle[]): number {
  let peak = 0;
  let worst = 0;
  for (const c of candles) {
    peak = Math.max(peak, c.close);
    if (peak > 0) worst = Math.min(worst, ((c.close - peak) / peak) * 100);
  }
  return worst;
}
