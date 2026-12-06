import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryKV } from '@/lib/store/kv';
import { UpstreamError } from '@/lib/http';
import type { Signal } from '@/lib/signals/types';

const h = vi.hoisted(() => ({
  balances: vi.fn(),
  collect: vi.fn(),
  signals: vi.fn(),
}));
vi.mock('@/lib/solana/rpc', () => ({ getWalletTokenBalances: h.balances }));
vi.mock('@/lib/collect', () => ({ collectTokenData: h.collect }));
vi.mock('@/lib/signals/snapshot', () => ({ snapshotSignals: h.signals }));

import { quickCheck } from './wallet-scan';

const bal = (mint: string, uiAmount: number) => ({ mint, uiAmount, decimals: 6, program: 'spl-token' as const });
const sig = (id: string, status: Signal['status'], severity: Signal['severity'] = 'none'): Signal =>
  ({ id, status, severity, value: null, summary: '', evidence: [] }) as Signal;
const snap = (mint: string, av: Record<string, string> = {}) => ({
  mint,
  name: `N_${mint}`,
  symbol: `S_${mint}`,
  availability: av,
});
const GOOD = () => [
  sig('mint_authority', 'ok'),
  sig('freeze_authority', 'ok'),
  sig('liquidity', 'ok'),
  sig('top10_share', 'not_checked'),
];

beforeEach(() => {
  vi.resetAllMocks();
  h.collect.mockImplementation(async (mint: string) => snap(mint));
  h.signals.mockImplementation(GOOD);
});

describe('quickCheck', () => {
  it('quickCheck caps concurrency at 5', async () => {
    const mints = Array.from({ length: 20 }, (_, i) => `M${i}`);
    h.balances.mockResolvedValue(mints.map((m, i) => bal(m, 100 - i)));
    let cur = 0;
    let max = 0;
    h.collect.mockImplementation(async (mint: string) => {
      cur++;
      max = Math.max(max, cur);
      await new Promise((r) => setTimeout(r, 5));
      cur--;
      return snap(mint);
    });
    const r = await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(r.items).toHaveLength(20);
    expect(max).toBeGreaterThan(1);
    expect(max).toBeLessThanOrEqual(5);
  });

  it('token absent on CoinGecko → noMarketData true, level null (only collect not_found decides)', async () => {
    h.balances.mockResolvedValue([bal('KNOWN', 1), bal('GHOST', 999)]);
    h.collect.mockImplementation(async (mint: string) => {
      if (mint === 'GHOST') throw new UpstreamError('not_found', 'x');
      return snap(mint);
    });
    const r = await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(h.collect).toHaveBeenCalledTimes(2);
    expect(h.collect).toHaveBeenCalledWith('KNOWN', expect.anything(), expect.objectContaining({ quick: true }));
    expect(r.items.find((i) => i.mint === 'GHOST')).toMatchObject({ noMarketData: true, level: null, checked: [], uiAmount: 999 });
    expect(r.items[0].mint).toBe('KNOWN'); // market data first
  });

  it('other errors → error item, others continue', async () => {
    h.balances.mockResolvedValue([bal('B', 2), bal('C', 1)]);
    h.collect.mockImplementation(async (mint: string) => {
      if (mint === 'B') throw new Error('boom');
      return snap(mint);
    });
    const kv = new MemoryKV();
    const r = await quickCheck('OWNER', { kv });
    expect(r.items.find((i) => i.mint === 'B')).toMatchObject({ error: true, level: null, noMarketData: false });
    expect(r.items.find((i) => i.mint === 'C')!.level).toBe('Low');
    expect(await kv.get('quick:B')).toBeNull();
  });

  it('quick check marks non-quick signals as notChecked', async () => {
    h.balances.mockResolvedValue([bal('A', 1)]);
    h.signals.mockReturnValue([
      sig('mint_authority', 'ok'),
      sig('freeze_authority', 'ok'),
      sig('liquidity', 'ok', 'high'),
      sig('pool_age', 'unavailable'),
      sig('top10_share', 'not_checked'),
      sig('holder_trend', 'not_checked'),
    ]);
    const r = await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(r.items[0]).toMatchObject({
      level: 'High',
      checked: ['mint_authority', 'freeze_authority', 'liquidity'],
      unavailable: ['pool_age'],
      notChecked: ['top10_share', 'holder_trend'],
    });
  });

  it('missing authority signal → level null + partial, and not cached', async () => {
    h.balances.mockResolvedValue([bal('A', 1)]);
    h.signals.mockReturnValue([
      sig('mint_authority', 'unavailable'),
      sig('freeze_authority', 'unavailable'),
      sig('liquidity', 'ok'),
    ]);
    const kv = new MemoryKV();
    const r = await quickCheck('OWNER', { kv });
    expect(r.items[0]).toMatchObject({ level: null, partial: true });
    expect(await kv.get('quick:A')).toBeNull();
  });

  it('partial result (source error / unavailable signal) is not cached', async () => {
    h.balances.mockResolvedValue([bal('A', 1), bal('B', 1)]);
    h.collect.mockImplementation(async (mint: string) => snap(mint, mint === 'A' ? { pools: 'error' } : { pools: 'plan' }));
    const kv = new MemoryKV();
    await quickCheck('OWNER', { kv });
    expect(await kv.get('quick:A')).toBeNull();
    expect(await kv.get('quick:B')).toBeNull();
    h.collect.mockImplementation(async (mint: string) => snap(mint));
    h.signals.mockReturnValue([...GOOD(), sig('pool_age', 'unavailable')]);
    await quickCheck('OWNER', { kv });
    expect(await kv.get('quick:A')).toBeNull();
  });

  it('complete result is cached 900 s, noMarketData only 120 s', async () => {
    h.balances.mockResolvedValue([bal('A', 1), bal('G', 1)]);
    h.collect.mockImplementation(async (mint: string) => {
      if (mint === 'G') throw new UpstreamError('not_found', 'x');
      return snap(mint);
    });
    const kv = new MemoryKV();
    const set = vi.spyOn(kv, 'set');
    await quickCheck('OWNER', { kv });
    const ttl = (k: string) => set.mock.calls.find((c) => c[0] === k)![2]?.ttlSec;
    expect(ttl('quick:A')).toBe(900);
    expect(ttl('quick:G')).toBe(120);
  });

  it('aggregates duplicate token accounts by mint before the cap', async () => {
    h.balances.mockResolvedValue([bal('A', 1), bal('B', 5), bal('A', 7)]);
    const r = await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(r.items.map((i) => [i.mint, i.uiAmount])).toEqual([['A', 8], ['B', 5]]);
    expect(h.collect).toHaveBeenCalledTimes(2);
  });

  it('caps at 50 tokens by uiAmount and reports truncated', async () => {
    h.balances.mockResolvedValue(Array.from({ length: 70 }, (_, i) => bal(`M${i}`, i + 1)));
    const r = await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(r.truncated).toBe(true);
    expect(r.items).toHaveLength(50);
    expect(r.items.some((i) => i.mint === 'M0')).toBe(false);
    expect(h.collect).toHaveBeenCalledTimes(50);
  });

  it('serves repeated mints from the KV cache', async () => {
    h.balances.mockResolvedValue([bal('A', 1)]);
    const kv = new MemoryKV();
    await quickCheck('OWNER', { kv });
    await quickCheck('OWNER', { kv });
    expect(h.collect).toHaveBeenCalledTimes(1);
  });
});
