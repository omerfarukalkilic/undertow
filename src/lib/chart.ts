import type { Candle } from '@/lib/coingecko/schemas';

/*
 * Candlestick geometry for a static SVG (no chart library, no client script). Prices on a linear scale; volume as
 * bars under the candles. Coordinates are in viewBox units; the SVG scales to its container.
 */

export interface ChartBox {
  width: number;
  height: number;
  /** right gutter for the price labels */
  axis: number;
  /** share of the height kept for volume bars */
  volumeShare: number;
}
export const DEFAULT_BOX: ChartBox = { width: 800, height: 320, axis: 96, volumeShare: 0.18 };

export interface CandleBar {
  x: number;
  w: number;
  wickTop: number;
  wickBottom: number;
  bodyTop: number;
  bodyHeight: number;
  volTop: number;
  volHeight: number;
  up: boolean;
  candle: Candle;
}

export interface ChartGeometry {
  box: ChartBox;
  bars: CandleBar[];
  ticks: Array<{ y: number; price: number }>;
  low: number;
  high: number;
  first: Candle;
  last: Candle;
  /** close of the last candle against the open of the first, in percent */
  changePct: number;
}

const PAD_TOP = 8;
const GAP = 6; // between the price area and the volume bars

/** Null when there is nothing to draw (no candles, or prices that are not positive numbers). */
export function chartGeometry(candles: Candle[], box: ChartBox = DEFAULT_BOX, tickCount = 4): ChartGeometry | null {
  const cs = candles.filter((c) => [c.open, c.high, c.low, c.close].every((v) => Number.isFinite(v) && v > 0));
  if (!cs.length) return null;
  const first = cs[0];
  const last = cs[cs.length - 1];

  let low = Math.min(...cs.map((c) => Math.min(c.low, c.open, c.close)));
  let high = Math.max(...cs.map((c) => Math.max(c.high, c.open, c.close)));
  if (high === low) {
    // a flat line still gets a visible band
    low *= 0.99;
    high *= 1.01;
  }
  const plotW = box.width - box.axis;
  const volH = box.height * box.volumeShare;
  const priceBottom = box.height - volH - GAP;
  const priceH = priceBottom - PAD_TOP;
  const y = (p: number) => PAD_TOP + ((high - p) / (high - low)) * priceH;
  const maxVol = Math.max(0, ...cs.map((c) => (Number.isFinite(c.volumeUsd) ? c.volumeUsd : 0)));

  const slot = plotW / cs.length;
  const w = Math.max(1, Math.min(14, slot * 0.7));
  const bars = cs.map((c, i): CandleBar => {
    const top = y(Math.max(c.open, c.close));
    const bottom = y(Math.min(c.open, c.close));
    const vh = maxVol > 0 && Number.isFinite(c.volumeUsd) ? (Math.max(0, c.volumeUsd) / maxVol) * volH : 0;
    return {
      x: i * slot + (slot - w) / 2,
      w,
      wickTop: y(c.high),
      wickBottom: y(c.low),
      bodyTop: top,
      bodyHeight: Math.max(1, bottom - top),
      volTop: box.height - vh,
      volHeight: vh,
      up: c.close >= c.open,
      candle: c,
    };
  });
  const ticks = Array.from({ length: tickCount }, (_, i) => {
    const price = high - ((high - low) * i) / (tickCount - 1);
    return { y: y(price), price };
  });
  return { box, bars, ticks, low, high, first, last, changePct: ((last.close - first.open) / first.open) * 100 };
}
