import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryKV } from '@/lib/store/kv';
import { UpstreamError } from '@/lib/http';
import type { Signal } from '@/lib/signals/types';

const h = vi.hoisted(() => ({
  balances: vi.fn(),
  tokensMulti: vi.fn(),
  collect: vi.fn(),
  signals: vi.fn(),
}));
vi.mock('@/lib/solana/rpc', () => ({ getWalletTokenBalances: h.balances }));
vi.mock('@/lib/coingecko/client', () => ({ cg: { tokensMulti: h.tokensMulti } }));
vi.mock('@/lib/collect', () => ({ collectTokenData: h.collect }));
vi.mock('@/lib/signals/snapshot', () => ({ snapshotSignals: h.signals }));

import { quickCheck } from './wallet-scan';

const bal = (mint: string, uiAmount: number) => ({ mint, uiAmount, decimals: 6, program: 'spl-token' as const });
const sig = (id: string, status: Signal['status'], severity: Signal['severity'] = 'none'): Signal =>
  ({ id, status, severity, value: null, summary: '', evidence: [] }) as Signal;
const multi = (...mints: string[]) => mints.map((address) => ({ address, name: `N_${address}`, symbol: `S_${address}` }));

beforeEach(() => {
  vi.resetAllMocks();
  h.collect.mockImplementation(async (mint: string) => ({ mint, name: `N_${mint}`, symbol: `S_${mint}`, availability: {} }));
  h.signals.mockReturnValue([sig('liquidity', 'ok'), sig('top10_share', 'not_checked')]);
});

describe('quickCheck', () => {
  it('quickCheck caps concurrency at 5', async () => {
    const mints = Array.from({ length: 20 }, (_, i) => `M${i}`);
    h.balances.mockResolvedValue(mints.map((m, i) => bal(m, 100 - i)));
    h.tokensMulti.mockResolvedValue(multi(...mints));
    let cur = 0;
    let max = 0;
    h.collect.mockImplementation(async (mint: string) => {
      cur++;
      max = Math.max(max, cur);
      await new Promise((r) => setTimeout(r, 5));
      cur--;
      return { mint, name: 'n', symbol: 's', availability: {} };
    });
    const r = await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(r.items).toHaveLength(20);
    expect(max).toBeGreaterThan(1);
    expect(max).toBeLessThanOrEqual(5);
  });

  it('token absent on CoinGecko → noMarketData true, level null', async () => {
    h.balances.mockResolvedValue([bal('KNOWN', 1), bal('GHOST', 999)]);
    h.tokensMulti.mockResolvedValue(multi('KNOWN'));
    const r = await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(h.collect).toHaveBeenCalledTimes(1);
    expect(h.collect).toHaveBeenCalledWith('KNOWN', expect.anything(), expect.objectContaining({ quick: true }));
    const ghost = r.items.find((i) => i.mint === 'GHOST')!;
    expect(ghost).toMatchObject({ noMarketData: true, level: null, checked: [], uiAmount: 999 });
    expect(r.items[0].mint).toBe('KNOWN'); // market data first
  });

  it('collect not_found → noMarketData; other error → error item, others continue', async () => {
    h.balances.mockResolvedValue([bal('A', 3), bal('B', 2), bal('C', 1)]);
    h.tokensMulti.mockResolvedValue(multi('A', 'B', 'C'));
    h.collect.mockImplementation(async (mint: string) => {
      if (mint === 'A') throw new UpstreamError('not_found', 'x');
      if (mint === 'B') throw new Error('boom');
      return { mint, name: 'c', symbol: 'c', availability: {} };
    });
    const r = await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(r.items.find((i) => i.mint === 'A')).toMatchObject({ noMarketData: true, level: null });
    expect(r.items.find((i) => i.mint === 'B')).toMatchObject({ error: true, level: null, noMarketData: false });
    expect(r.items.find((i) => i.mint === 'C')!.level).toBe('Low');
  });

  it('quick check marks non-quick signals as notChecked', async () => {
    h.balances.mockResolvedValue([bal('A', 1)]);
    h.tokensMulti.mockResolvedValue(multi('A'));
    h.signals.mockReturnValue([
      sig('liquidity', 'ok', 'high'),
      sig('mint_authority', 'unavailable'),
      sig('top10_share', 'not_checked'),
      sig('holder_trend', 'not_checked'),
    ]);
    const r = await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(r.items[0]).toMatchObject({
      level: 'High',
      checked: ['liquidity'],
      unavailable: ['mint_authority'],
      notChecked: ['top10_share', 'holder_trend'],
    });
  });

  it('caps at 50 tokens by uiAmount, reports truncated, batches tokensMulti', async () => {
    h.balances.mockResolvedValue(Array.from({ length: 70 }, (_, i) => bal(`M${i}`, i + 1)));
    h.tokensMulti.mockImplementation(async (mints: string[]) => multi(...mints));
    const r = await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(r.truncated).toBe(true);
    expect(r.items).toHaveLength(50);
    expect(r.items.some((i) => i.mint === 'M0')).toBe(false);
    expect(h.tokensMulti.mock.calls.length).toBeGreaterThan(1);
    for (const [m] of h.tokensMulti.mock.calls) expect(m.length).toBeLessThanOrEqual(30);
  });

  it('serves repeated mints from the KV cache', async () => {
    h.balances.mockResolvedValue([bal('A', 1)]);
    h.tokensMulti.mockResolvedValue(multi('A'));
    const kv = new MemoryKV();
    await quickCheck('OWNER', { kv });
    await quickCheck('OWNER', { kv });
    expect(h.collect).toHaveBeenCalledTimes(1);
    expect(h.tokensMulti).toHaveBeenCalledTimes(1);
  });
});
