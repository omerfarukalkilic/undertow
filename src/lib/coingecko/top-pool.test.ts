import { describe, expect, it } from 'vitest';
import { pickTopPool } from './top-pool';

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
