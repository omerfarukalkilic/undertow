import { describe, expect, it } from 'vitest';
import { countedLiquidity, isTradedPool, pickTopPool } from './top-pool';

const p = (name: string, reserveUsd: number, h24: number | null) =>
  ({ name, reserveUsd, volumeUsd: h24 === null ? null : { m5: null, m15: null, m30: null, h1: null, h6: null, h24 } });

describe('pickTopPool', () => {
  it('skips spoofed reserves that barely trade (live USDC pool list, 2026-12-07)', () => {
    const pools = [p('ACR / USDC', 2_742_209_371, 3_090_216), p('GRAM / USDC', 9_883_381_590, 247_562), p('MONERO / USDC', 784_624_315, 1_866_853), p('SOL / USDC', 14_269_667, 63_641_011)];
    expect(pickTopPool(pools)!.name).toBe('SOL / USDC');
  });
  it('keeps the deep pool when it also trades (live JUP list: meteora 1.44M reserve over orca 0.43M)', () => {
    expect(pickTopPool([p('JUP / SOL orca', 425_738, 2_477_854), p('JUP / SOL meteora', 1_438_077, 1_892_147)])!.name).toBe('JUP / SOL meteora');
  });
  it('falls back to reserve when no pool reports volume, and on ties', () => {
    expect(pickTopPool([p('a', 10, null), p('b', 20, null)])!.name).toBe('b');
    expect(pickTopPool([p('a', 100, 50), p('b', 200, 50)])!.name).toBe('b');
  });
  it('undefined for no pools', () => {
    expect(pickTopPool([])).toBeUndefined();
  });
});

describe('pickTopPool with a spoofed pool that out-trades a small real one', () => {
  it('a traded $50K pool beats a $9B reserve with $250K volume (0.003% turnover)', () => {
    expect(pickTopPool([p('SCAM / TKN', 9_000_000_000, 250_000), p('TKN / SOL', 50_000, 20_000)])!.name).toBe('TKN / SOL');
  });
  it('when nothing trades, the old reserve-based choice stays', () => {
    expect(pickTopPool([p('a', 1_000, 1), p('b', 5_000, 2)])!.name).toBe('b');
  });
});

describe('isTradedPool / countedLiquidity', () => {
  it('counts pools turning over at least 1% of reserve a day, and pools of unknown volume', () => {
    expect(isTradedPool(p('real quiet', 81_744, 1_917))).toBe(true); // live JUP/USDC meteora, 2.3%
    expect(isTradedPool(p('gram', 9_883_381_590, 247_562))).toBe(false);
    expect(isTradedPool(p('monero', 784_624_315, 1_866_853))).toBe(false); // 0.24%
    expect(isTradedPool(p('unknown', 1_000, null))).toBe(true);
  });
  it('sums the counted pools and reports what was left out', () => {
    expect(countedLiquidity([p('a', 100, 50), p('b', 1_000_000, 10), p('c', 300, null)])).toEqual({ usd: 400, counted: 2, leftOut: 1, leftOutUsd: 1_000_000 });
  });
});
