import { describe, expect, it } from 'vitest';
import { chartGeometry, DEFAULT_BOX } from './chart';

const c = (t: number, open: number, high: number, low: number, close: number, volumeUsd = 100) => ({ t, open, high, low, close, volumeUsd });

describe('chartGeometry', () => {
  it('maps the highest high to the top and the lowest low to the bottom of the price area', () => {
    const g = chartGeometry([c(1, 1, 2, 0.5, 1.5), c(2, 1.5, 4, 1, 3, 400)])!;
    expect(g.high).toBe(4);
    expect(g.low).toBe(0.5);
    expect(g.bars[1].wickTop).toBeCloseTo(8); // PAD_TOP
    expect(g.bars[0].wickBottom).toBeCloseTo(g.ticks[g.ticks.length - 1].y);
    expect(g.ticks[0].price).toBe(4);
    expect(g.bars[1].up).toBe(true);
    // the biggest volume fills the volume band
    expect(g.bars[1].volTop).toBeCloseTo(DEFAULT_BOX.height * (1 - DEFAULT_BOX.volumeShare));
    expect(g.changePct).toBeCloseTo(200);
  });

  it('keeps candles inside the plot, left of the price labels', () => {
    const g = chartGeometry(Array.from({ length: 180 }, (_, i) => c(i, 1, 1.2, 0.9, 1.1)))!;
    const last = g.bars[g.bars.length - 1];
    expect(last.x + last.w).toBeLessThanOrEqual(DEFAULT_BOX.width - DEFAULT_BOX.axis);
    expect(g.bars.every((b) => b.w >= 1)).toBe(true);
  });

  it('draws a flat price as a band, a down candle as down, and skips broken candles', () => {
    const g = chartGeometry([c(1, 2, 2, 2, 2), c(2, 2, 2, 2, 1.9), c(3, Number.NaN, 1, 1, 1), c(4, 0, 0, 0, 0)])!;
    expect(g.bars).toHaveLength(2);
    expect(g.bars[1].up).toBe(false);
    expect(g.bars.every((b) => b.bodyHeight >= 1)).toBe(true);
    expect(chartGeometry([])).toBeNull();
    expect(chartGeometry([c(1, 0, 0, 0, 0)])).toBeNull();
  });

  it('volume of zero everywhere draws no volume bars', () => {
    const g = chartGeometry([c(1, 1, 1.1, 0.9, 1, 0), c(2, 1, 1.1, 0.9, 1, 0)])!;
    expect(g.bars.every((b) => b.volHeight === 0)).toBe(true);
  });

  it('draws the closes as one line ending at the last close, and marks the highest close', () => {
    const g = chartGeometry([c(1, 1, 1.2, 0.9, 1.1), c(2, 1.1, 3, 1, 2.5), c(3, 2.5, 2.6, 1.4, 1.5, 0)])!;
    expect(g.line.startsWith('M')).toBe(true);
    expect(g.area.endsWith('Z')).toBe(true);
    expect(g.peak.price).toBe(2.5);
    expect(g.peak.t).toBe(2);
    expect(g.end.price).toBe(1.5);
    expect(g.end.x).toBeCloseTo(g.bars[2].x + g.bars[2].w / 2);
    expect(g.volume.endsWith('Z')).toBe(true);
    // no volume anywhere draws no band
    expect(chartGeometry([c(1, 1, 1.1, 0.9, 1, 0), c(2, 1, 1.1, 0.9, 1, 0)])!.volume).toBe('');
  });
});
