import { describe, expect, it } from 'vitest';
import type { Evidence } from '@/lib/evidence';
import jesus from '@/fixtures/cases/jesus.json';
import { maxDrop, reportCandles } from './report-candles';

const H = 3_600_000;
const c = (t: number, close: number, volumeUsd = 10) => ({ t, open: close, high: close, low: close, close, volumeUsd });
const ev = (items: unknown[]): Evidence[] => [{ id: 'E1', source: 'coingecko:pool_ohlcv', label: 'Hourly OHLCV of top pool abc', value: { items } } as unknown as Evidence];

describe('reportCandles', () => {
  it('reads the top pool candles inside the window, sorted, and drops broken rows', () => {
    const end = 200 * H;
    const out = reportCandles(ev([c(199 * H, 2), c(20 * H, 9), c(190 * H, 1), { t: 195 * H, open: 0, high: 1, low: 1, close: 1, volumeUsd: 1 }, c(201 * H, 5)]), end);
    expect(out.map((x) => x.t)).toEqual([190 * H, 199 * H]);
  });

  it('is empty without the evidence', () => {
    expect(reportCandles([], 0)).toEqual([]);
  });

  it('reads the archived So Did Jesus hours', () => {
    const r = jesus as unknown as { evidence: Evidence[]; generatedAt: string };
    expect(reportCandles(r.evidence, Date.parse(r.generatedAt)).length).toBe(79);
  });
});

describe('maxDrop', () => {
  it('is the largest fall in close from an earlier high close, in percent', () => {
    expect(maxDrop([c(1, 10), c(2, 40), c(3, 20), c(4, 30), c(5, 4)])).toBeCloseTo(-90);
  });
  it('is 0 when the close never falls', () => {
    expect(maxDrop([c(1, 1), c(2, 2)])).toBe(0);
    expect(maxDrop([])).toBe(0);
  });
});
