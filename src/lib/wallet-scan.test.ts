import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryKV } from '@/lib/store/kv';
import { UpstreamError } from '@/lib/http';
import type { Signal } from '@/lib/signals/types';

const h = vi.hoisted(() => ({
  balances: vi.fn(),
  infos: vi.fn(),
  collect: vi.fn(),
  multi: vi.fn(),
  signals: vi.fn(),
}));
vi.mock('@/lib/solana/rpc', () => ({ getWalletTokenBalances: h.balances, getMintInfos: h.infos }));
vi.mock('@/lib/coingecko/client', () => ({ cg: { tokensMulti: h.multi } }));
vi.mock('@/lib/collect', () => ({ collectTokenData: h.collect }));
vi.mock('@/lib/signals/snapshot', () => ({ snapshotSignals: h.signals }));

import { quickCheck } from './wallet-scan';

const bal = (mint: string, uiAmount: number) => ({ mint, uiAmount, decimals: 6, program: 'spl-token' as const });
const sig = (id: string, status: Signal['status'], severity: Signal['severity'] = 'none'): Signal =>
  ({ id, status, severity, value: null, summary: '', evidence: [] }) as Signal;
const snap = (mint: string, av: Record<string, string> = {}, mintInfo?: object) => ({
  mint,
  mintInfo,
  name: `N_${mint}`,
  symbol: `S_${mint}`,
  availability: av,
});
const GOOD = () => [
  { ...sig('mint_authority', 'ok'), value: false },
  { ...sig('freeze_authority', 'ok'), value: true },
  sig('liquidity', 'ok'),
  sig('top10_share', 'not_checked'),
];

beforeEach(() => {
  vi.resetAllMocks();
  h.collect.mockImplementation(async (mint: string) => snap(mint));
  h.multi.mockImplementation(async (mints: string[]) => mints.map((address) => ({ address })));
  h.infos.mockImplementation(async (mints: string[]) => new Map(mints.map((m) => [m, { mintAuthority: null, freezeAuthority: null }])));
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

  it('missing authority signal → level null + partial', async () => {
    h.balances.mockResolvedValue([bal('A', 1)]);
    h.signals.mockReturnValue([
      sig('mint_authority', 'unavailable'),
      sig('freeze_authority', 'unavailable'),
      sig('liquidity', 'ok'),
    ]);
    const kv = new MemoryKV();
    const r = await quickCheck('OWNER', { kv });
    expect(r.items[0]).toMatchObject({ level: null, partial: true });
  });

  it('pool data failed (liquidity unavailable) → no level, as on the report (never Low on missing market)', async () => {
    h.balances.mockResolvedValue([bal('A', 1)]);
    h.signals.mockReturnValue([{ ...sig('mint_authority', 'ok'), value: false }, { ...sig('freeze_authority', 'ok'), value: false }, sig('liquidity', 'unavailable')]);
    const r = await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(r.items[0]).toMatchObject({ level: null, partial: true });
  });

  it('spam with huge balances does not push real holdings past the cap', async () => {
    const spam = Array.from({ length: 60 }, (_, i) => bal(`SPAM${i}`, 1e12 + i));
    h.balances.mockResolvedValue([...spam, bal('JUP', 10)]);
    h.multi.mockImplementation(async (mints: string[]) => mints.filter((m) => m === 'JUP').map((address) => ({ address })));
    const r = await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(r.truncated).toBe(true);
    expect(r.items).toHaveLength(50);
    expect(r.items[0]).toMatchObject({ mint: 'JUP', level: 'Low' });
    expect(h.collect).toHaveBeenCalledTimes(1);
  });

  it('partial result is cached for 60 s, never 900', async () => {
    h.balances.mockResolvedValue([bal('A', 1), bal('B', 1), bal('C', 1)]);
    h.collect.mockImplementation(async (mint: string) => snap(mint, mint === 'A' ? { pools: 'error' } : mint === 'B' ? { pools: 'plan' } : {}));
    h.signals.mockImplementation(() => [...GOOD(), sig('pool_age', 'unavailable')]);
    const kv = new MemoryKV();
    const set = vi.spyOn(kv, 'set');
    await quickCheck('OWNER', { kv });
    for (const m of ['A', 'B', 'C']) expect(set.mock.calls.find((c) => c[0] === `quick:${m}`)![2]?.ttlSec).toBe(60);
  });

  it('missing authority (partial) is cached for 60 s', async () => {
    h.balances.mockResolvedValue([bal('A', 1)]);
    h.signals.mockReturnValue([sig('mint_authority', 'unavailable'), sig('liquidity', 'ok')]);
    const kv = new MemoryKV();
    const set = vi.spyOn(kv, 'set');
    await quickCheck('OWNER', { kv });
    expect(set.mock.calls[0][2]?.ttlSec).toBe(60);
  });

  it('thrown non-not_found error is cached for 60 s', async () => {
    h.balances.mockResolvedValue([bal('A', 1)]);
    h.collect.mockRejectedValue(new Error('boom'));
    const kv = new MemoryKV();
    const set = vi.spyOn(kv, 'set');
    await quickCheck('OWNER', { kv });
    expect(set.mock.calls[0][2]?.ttlSec).toBe(60);
  });

  it('complete result is cached 900 s', async () => {
    h.balances.mockResolvedValue([bal('A', 1)]);
    const kv = new MemoryKV();
    const set = vi.spyOn(kv, 'set');
    await quickCheck('OWNER', { kv });
    expect(set.mock.calls[0][2]?.ttlSec).toBe(900);
  });

  it('spam token (mint ok, pools/info not_found) → noMarketData with authority, cached 300 s, 0 collect calls on rescan', async () => {
    h.balances.mockResolvedValue([bal('SPAM', 1)]);
    h.collect.mockImplementation(async (mint: string) => snap(mint, { pools: 'not_found', info: 'not_found', mintInfo: 'ok' }, { mintAuthority: 'X', freezeAuthority: null }));
    const kv = new MemoryKV();
    const set = vi.spyOn(kv, 'set');
    const r = await quickCheck('OWNER', { kv });
    expect(r.items[0]).toMatchObject({ noMarketData: true, level: null, authority: { mint: 'open', freeze: 'revoked' } });
    expect(set.mock.calls[0][2]?.ttlSec).toBe(300);
    expect(h.infos).not.toHaveBeenCalled(); // reused the snapshot's mintInfo
    h.collect.mockClear();
    h.multi.mockClear();
    await quickCheck('OWNER', { kv });
    expect(h.collect).not.toHaveBeenCalled();
    expect(h.multi).not.toHaveBeenCalled();
  });

  it('mint absent from tokensMulti → noMarketData, no collect, cached 300 s', async () => {
    h.balances.mockResolvedValue([bal('KNOWN', 2), bal('GHOST', 1)]);
    h.multi.mockResolvedValue([{ address: 'KNOWN' }]);
    const kv = new MemoryKV();
    const set = vi.spyOn(kv, 'set');
    const r = await quickCheck('OWNER', { kv });
    expect(h.collect).toHaveBeenCalledTimes(1);
    expect(h.collect).toHaveBeenCalledWith('KNOWN', expect.anything(), expect.anything());
    expect(r.items.find((i) => i.mint === 'GHOST')).toMatchObject({ noMarketData: true, level: null });
    expect(set.mock.calls.find((c) => c[0] === 'quick:GHOST')![2]?.ttlSec).toBe(300);
  });

  it('absent mints get authority from ONE batched getMintInfos call', async () => {
    h.balances.mockResolvedValue([bal('S1', 3), bal('S2', 2), bal('S3', 1)]);
    h.multi.mockResolvedValue([]);
    h.infos.mockResolvedValue(
      new Map([
        ['S1', { mintAuthority: 'X', freezeAuthority: 'F' }],
        ['S2', { mintAuthority: null, freezeAuthority: null }],
        ['S3', null],
      ]),
    );
    const r = await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(h.infos).toHaveBeenCalledTimes(1);
    expect(h.infos.mock.calls[0][0].sort()).toEqual(['S1', 'S2', 'S3']);
    expect(h.collect).not.toHaveBeenCalled();
    const by = Object.fromEntries(r.items.map((i) => [i.mint, i.authority]));
    expect(by.S1).toEqual({ mint: 'open', freeze: 'open' });
    expect(by.S2).toEqual({ mint: 'revoked', freeze: 'revoked' });
    expect(by.S3).toEqual({ mint: 'unknown', freeze: 'unknown' });
  });

  it('authority RPC failure → unknown, item still returned, cached 60 s; known authority cached 300 s', async () => {
    h.balances.mockResolvedValue([bal('S1', 1)]);
    h.multi.mockResolvedValue([]);
    h.infos.mockRejectedValue(new Error('rpc down'));
    const kv = new MemoryKV();
    const set = vi.spyOn(kv, 'set');
    const r = await quickCheck('OWNER', { kv });
    expect(r.items[0]).toMatchObject({ noMarketData: true, level: null, authority: { mint: 'unknown', freeze: 'unknown' } });
    expect(set.mock.calls[0][2]?.ttlSec).toBe(60);
  });

  it('full-data item authority is derived from its signals', async () => {
    h.balances.mockResolvedValue([bal('A', 1), bal('B', 1)]);
    h.signals.mockImplementation((s: { mint: string }) =>
      s.mint === 'A'
        ? [{ ...sig('mint_authority', 'ok'), value: true }, { ...sig('freeze_authority', 'ok'), value: false }]
        : [sig('mint_authority', 'unavailable'), sig('freeze_authority', 'unavailable'), sig('liquidity', 'ok')],
    );
    const r = await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(r.items.find((i) => i.mint === 'A')!.authority).toEqual({ mint: 'open', freeze: 'revoked' });
    expect(r.items.find((i) => i.mint === 'B')!.authority).toEqual({ mint: 'unknown', freeze: 'unknown' });
  });

  it('tokensMulti batch failure → its mints go through collect, not noMarketData, failure not cached', async () => {
    h.balances.mockResolvedValue([bal('A', 1)]);
    h.multi.mockRejectedValue(new Error('429'));
    const kv = new MemoryKV();
    const r = await quickCheck('OWNER', { kv });
    expect(h.collect).toHaveBeenCalledTimes(1);
    expect(r.items[0]).toMatchObject({ noMarketData: false, level: 'Low' });
  });

  it('batches tokensMulti in groups of 30', async () => {
    h.balances.mockResolvedValue(Array.from({ length: 50 }, (_, i) => bal(`M${i}`, i + 1)));
    await quickCheck('OWNER', { kv: new MemoryKV() });
    expect(h.multi.mock.calls.map((c) => c[0].length).sort()).toEqual([20, 30]);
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

  it('legacy cache entry without authority → authority unknown, no collect', async () => {
    const kv = new MemoryKV();
    h.balances.mockResolvedValue([bal('OLD', 5)]);
    await kv.set('quick:OLD', { mint: 'OLD', level: 'Low', checked: [], notChecked: [], unavailable: [], noMarketData: false });
    const { items } = await quickCheck('OWNER', { kv });
    expect(items[0].authority).toEqual({ mint: 'unknown', freeze: 'unknown' });
    expect(items[0].level).toBe('Low');
    expect(h.collect).not.toHaveBeenCalled();
  });
});
