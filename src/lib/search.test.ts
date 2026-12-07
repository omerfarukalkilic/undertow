import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryKV } from '@/lib/store/kv';

const h = vi.hoisted(() => ({ searchPools: vi.fn() }));
vi.mock('@/lib/coingecko/client', () => ({ cg: { searchPools: h.searchPools } }));

import { searchTokens } from './search';

const MINT_A = 'So11111111111111111111111111111111111111112';
const pool = (name: string, base: string, quote: string, reserveUsd: number) => ({
  address: `P_${name}_${reserveUsd}`,
  name,
  reserveUsd,
  baseTokenId: `solana_${base}`,
  quoteTokenId: `solana_${quote}`,
});

describe('searchTokens', () => {
  beforeEach(() => h.searchPools.mockReset());

  it('search groups pools by base token and sorts by liquidity', async () => {
    h.searchPools.mockResolvedValue([
      pool('Bonk / SOL', 'MINT_BONK', 'WSOL', 100),
      pool('Bonk / USDC', 'MINT_BONK', 'USDC', 50),
      pool('Big / SOL', 'MINT_BIG', 'WSOL', 1000),
      pool('Small / SOL', 'MINT_SMALL', 'WSOL', 10),
    ]);
    const r = await searchTokens('bo', new MemoryKV());
    expect(r.map((x) => x.mint)).toEqual(['MINT_BIG', 'MINT_BONK', 'MINT_SMALL']);
    expect(r[1]).toEqual({ mint: 'MINT_BONK', name: 'Bonk', symbol: 'Bonk', liquidityUsd: 150, poolCount: 2 });
  });

  it('quote tokens never become results and results are capped at 10', async () => {
    h.searchPools.mockResolvedValue(
      Array.from({ length: 15 }, (_, i) => pool(`T${i} / SOL`, `M${i}`, 'WSOL', i + 1)),
    );
    const r = await searchTokens('tt', new MemoryKV());
    expect(r).toHaveLength(10);
    expect(r.some((x) => x.mint === 'WSOL')).toBe(false);
  });

  it('same symbol from two mints returns both', async () => {
    h.searchPools.mockResolvedValue([
      pool('PEPE / SOL', 'MINT_1', 'WSOL', 5),
      pool('PEPE / SOL', 'MINT_2', 'WSOL', 7),
    ]);
    const r = await searchTokens('pepe', new MemoryKV());
    expect(r.map((x) => x.mint).sort()).toEqual(['MINT_1', 'MINT_2']);
  });

  it('mint-shaped query short-circuits', async () => {
    const r = await searchTokens(MINT_A, new MemoryKV());
    expect(h.searchPools).not.toHaveBeenCalled();
    expect(r).toEqual([{ mint: MINT_A, name: null, symbol: null, liquidityUsd: 0, poolCount: 0 }]);
  });

  it('caps name and symbol at 64 chars and caches by lowercased query', async () => {
    h.searchPools.mockResolvedValue([pool(`${'x'.repeat(100)} / SOL`, 'M1', 'WSOL', 1)]);
    const kv = new MemoryKV();
    const r = await searchTokens('Foo', kv);
    expect(r[0].name).toHaveLength(64);
    await searchTokens('foo', kv);
    expect(h.searchPools).toHaveBeenCalledTimes(1);
  });

  it('uses included base token attrs, named by the highest-liquidity pool', async () => {
    h.searchPools.mockResolvedValue([
      { ...pool('lo / SOL', 'M1', 'WSOL', 1), baseToken: { name: 'Low Name', symbol: 'LOW' } },
      { ...pool('hi / SOL', 'M1', 'WSOL', 9), baseToken: { name: 'High Name', symbol: 'HIGH' } },
    ]);
    const r = await searchTokens('name', new MemoryKV());
    expect(r[0]).toMatchObject({ name: 'High Name', symbol: 'HIGH' });
  });

  it('an impersonator with a spoofed reserve that barely trades does not outrank the real token', async () => {
    const vol = (h24: number) => ({ volumeUsd: { m5: null, m15: null, m30: null, h1: null, h6: null, h24 } });
    h.searchPools.mockResolvedValue([
      { ...pool('TKN / FAKE', 'IMPOSTOR', 'FAKE', 9_000_000_000), ...vol(250_000) },
      { ...pool('TKN / SOL', 'REALTKN', 'WSOL', 50_000), ...vol(20_000) },
    ]);
    const r = await searchTokens('tkn', new MemoryKV());
    expect(r.map((x) => x.mint)).toEqual(['REALTKN', 'IMPOSTOR']);
    expect(r[1]).toMatchObject({ liquidityUsd: 0, poolCount: 1 });
  });

  it('excludes well-known quote mints unless the query names them', async () => {
    const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const rows = () => [
      pool('USDC / SOL', USDC, 'WSOL', 500),
      pool('Bonk / USDC', 'MINT_BONK', USDC, 5),
    ];
    h.searchPools.mockResolvedValue(rows());
    expect((await searchTokens('bonk', new MemoryKV())).map((x) => x.mint)).toEqual(['MINT_BONK']);
    h.searchPools.mockResolvedValue(rows());
    expect((await searchTokens('usdc', new MemoryKV())).map((x) => x.mint)).toContain(USDC);
  });
});
