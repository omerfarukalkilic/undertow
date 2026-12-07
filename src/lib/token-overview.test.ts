import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UpstreamError } from '@/lib/http';
import { MemoryKV } from '@/lib/store/kv';

const cgMock = vi.hoisted(() => ({ tokenSummary: vi.fn(), tokenPools: vi.fn(), poolOhlcv: vi.fn() }));
vi.mock('@/lib/coingecko/client', () => ({ cg: cgMock }));

import { buildHeader, overviewChart, overviewHeader, parseRange } from './token-overview';

const MINT = 'MintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const pool = (o: Record<string, unknown> = {}) => ({
  address: 'POOL1',
  name: 'AAA / SOL',
  poolCreatedAt: '2026-12-01T00:00:00Z',
  reserveUsd: 50_000,
  fdvUsd: null,
  marketCapUsd: null,
  priceChange: { h24: 12.5 },
  volumeUsd: { h24: 20_000 },
  tx24h: { buys: 10, sells: 4, buyers: 8, sellers: 3 },
  baseTokenId: `solana_${MINT}`,
  quoteTokenId: 'solana_So11111111111111111111111111111111111111112',
  dexId: 'raydium',
  basePriceUsd: 0.01,
  ...o,
});
const summary = { address: MINT, name: 'Alpha', symbol: 'AAA', imageUrl: 'https://evil.example/x.png', priceUsd: 0.011, fdvUsd: 1e6, marketCapUsd: null, totalReserveUsd: 50_000, volume24hUsd: 20_000 };

beforeEach(() => vi.resetAllMocks());

describe('buildHeader', () => {
  it('reads change and buys/sells from the mint side; drops foreign icons', () => {
    const h = buildHeader(MINT, summary, [pool()] as never, 'T')!;
    expect(h).toMatchObject({ name: 'Alpha', symbol: 'AAA', imageUrl: null, priceUsd: 0.011, liquidityUsd: 50_000, poolCount: 1 });
    expect(h.pool).toMatchObject({ change24h: 12.5, buys24h: 10, sells24h: 4, dexId: 'raydium' });
  });

  it('as the quote token: no base-side change, buys and sells swapped, no base price', () => {
    const q = pool({ baseTokenId: 'solana_OTHER', quoteTokenId: `solana_${MINT}`, name: 'OTHER / AAA 0.25%' });
    const h = buildHeader(MINT, null, [q] as never, 'T')!;
    expect(h.pool).toMatchObject({ change24h: null, buys24h: 4, sells24h: 10 });
    expect(h.priceUsd).toBeNull();
    expect(h.name).toBe('AAA');
  });

  it('nothing known is null', () => {
    expect(buildHeader(MINT, null, [], 'T')).toBeNull();
    expect(buildHeader(MINT, null, null, 'T')).toBeNull();
  });
});

describe('overviewHeader', () => {
  it('caches the header', async () => {
    cgMock.tokenSummary.mockResolvedValue(summary);
    cgMock.tokenPools.mockResolvedValue([pool()]);
    const kv = new MemoryKV();
    await overviewHeader(MINT, kv);
    await overviewHeader(MINT, kv);
    expect(cgMock.tokenSummary).toHaveBeenCalledTimes(1);
  });

  it('unknown to CoinGecko is null; an outage throws', async () => {
    cgMock.tokenSummary.mockRejectedValue(new UpstreamError('not_found', 'x'));
    cgMock.tokenPools.mockRejectedValue(new UpstreamError('not_found', 'x'));
    expect(await overviewHeader(MINT, new MemoryKV())).toBeNull();
    cgMock.tokenSummary.mockRejectedValue(new UpstreamError('upstream', 'x'));
    await expect(overviewHeader(MINT, new MemoryKV())).rejects.toThrow();
  });

  it('pools alone are enough', async () => {
    cgMock.tokenSummary.mockRejectedValue(new UpstreamError('upstream', 'x'));
    cgMock.tokenPools.mockResolvedValue([pool()]);
    const h = await overviewHeader(MINT, new MemoryKV());
    expect(h?.priceUsd).toBe(0.01);
  });
});

describe('overviewChart', () => {
  it('asks for the range in the mint price and returns candles oldest first', async () => {
    cgMock.poolOhlcv.mockResolvedValue([
      { t: 2, open: 1, high: 1, low: 1, close: 1, volumeUsd: 1 },
      { t: 1, open: 1, high: 1, low: 1, close: 1, volumeUsd: 1 },
      { t: 0, open: 0, high: 0, low: 0, close: 0, volumeUsd: 0 },
    ]);
    const ch = await overviewChart(MINT, 'POOL1', '30d', new MemoryKV());
    expect(cgMock.poolOhlcv).toHaveBeenCalledWith('POOL1', 'hour', 180, MINT, 4);
    expect(ch.candles.map((c) => c.t)).toEqual([1, 2]);
  });

  it('parseRange falls back to 24h', () => {
    expect(parseRange('7d')).toBe('7d');
    expect(parseRange('toString')).toBe('1d');
    expect(parseRange(['7d'])).toBe('1d');
    expect(parseRange(undefined)).toBe('1d');
  });
});

describe('overview upstream gate and partial failures', () => {
  it('a refused gate makes no CoinGecko call; a cached header needs no gate', async () => {
    const kv = new MemoryKV();
    await expect(overviewHeader(MINT, kv, Date.now, async () => false)).rejects.toThrow('rate limited');
    await expect(overviewChart(MINT, 'POOL1', '1d', kv, Date.now, async () => false)).rejects.toThrow('rate limited');
    expect(cgMock.tokenSummary).not.toHaveBeenCalled();
    expect(cgMock.poolOhlcv).not.toHaveBeenCalled();
    cgMock.tokenSummary.mockResolvedValue(summary);
    cgMock.tokenPools.mockResolvedValue([pool()]);
    await overviewHeader(MINT, kv);
    expect(await overviewHeader(MINT, kv, Date.now, async () => false)).not.toBeNull();
  });

  it('summary ok but pools failing: shown without a pool, and cached only briefly', async () => {
    cgMock.tokenSummary.mockResolvedValue(summary);
    cgMock.tokenPools.mockRejectedValue(new UpstreamError('rate_limited', 'x'));
    let t = 0;
    const kv = new MemoryKV(() => t);
    const h = await overviewHeader(MINT, kv, () => t);
    expect(h?.pool).toBeNull();
    expect(h?.priceUsd).toBe(0.011);
    t = 11_000;
    cgMock.tokenPools.mockResolvedValue([pool()]);
    expect((await overviewHeader(MINT, kv, () => t))?.pool?.address).toBe('POOL1');
  });
});
