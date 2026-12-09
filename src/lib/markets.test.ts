import { describe, expect, it, vi } from 'vitest';
import { cg } from '@/lib/coingecko/client';
import type { Pool } from '@/lib/coingecko/schemas';
import { ConfigError } from '@/lib/env';
import { MemoryKV } from '@/lib/store/kv';
import { loadMarketList, marketList, safeImageUrl, toRows } from './markets';

vi.mock('@/lib/coingecko/client', () => ({ cg: { trendingPools: vi.fn(), newPools: vi.fn() } }));

const SOL = 'So11111111111111111111111111111111111111112';
const A = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const B = 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
const pool = (address: string, base: string, extra: Partial<Pool> = {}): Pool => ({
  address,
  name: 'TOK / SOL',
  poolCreatedAt: '2026-12-06T00:00:00Z',
  reserveUsd: 1000,
  fdvUsd: null,
  marketCapUsd: null,
  priceChange: { m5: null, m15: null, m30: null, h1: null, h6: null, h24: -42.5 },
  volumeUsd: { m5: null, m15: null, m30: null, h1: null, h6: null, h24: 5000 },
  tx24h: { buys: 10, sells: 30, buyers: 5, sellers: 9 },
  baseTokenId: `solana_${base}`,
  quoteTokenId: `solana_${SOL}`,
  dexId: 'raydium',
  basePriceUsd: 0.0012,
  ...extra,
});

describe('toRows', () => {
  it('one row per token from its first pool, never SOL, with the pool figures', () => {
    const rows = toRows([
      pool('P1', A, { baseToken: { name: 'Alpha', symbol: 'ALP' } }),
      pool('P2', A, { reserveUsd: 9e9 }),
      pool('P3', SOL),
      pool('P4', B, { baseTokenId: `eth_${B}` }),
      pool('P5', B, { name: 'BETA / SOL' }),
    ]);
    expect(rows.map((r) => [r.mint, r.pool])).toEqual([[A, 'P1'], [B, 'P5']]);
    expect(rows[0]).toMatchObject({ name: 'Alpha', symbol: 'ALP', priceUsd: 0.0012, change24h: -42.5, volume24h: 5000, liquidityUsd: 1000, buys24h: 10, sells24h: 30 });
    expect(rows[1]).toMatchObject({ name: 'BETA', symbol: 'BETA' });
  });

  it('caps third-party names', () => {
    expect(toRows([pool('P1', A, { baseToken: { name: 'x'.repeat(500), symbol: null } })])[0].name).toHaveLength(64);
  });
});

describe('safeImageUrl', () => {
  it('keeps https icons from CoinGecko hosts only', () => {
    expect(safeImageUrl('https://coin-images.coingecko.com/coins/images/1/small/x.png')).toBe('https://coin-images.coingecko.com/coins/images/1/small/x.png');
    expect(safeImageUrl('https://assets.geckoterminal.com/abc.png?x=1')).toBe('https://assets.geckoterminal.com/abc.png?x=1');
    for (const u of ['missing.png', 'http://coin-images.coingecko.com/x.png', 'https://evil.example/x.png', 'https://coin-images.coingecko.com.evil.example/x.png', 'javascript:alert(1)', 'https://u:p@assets.geckoterminal.com/x.png', null]) {
      expect(safeImageUrl(u), String(u)).toBeNull();
    }
  });
  it('rows carry the checked icon', () => {
    const [row] = toRows([pool('P1', A, { baseToken: { name: 'A', symbol: 'A', imageUrl: 'https://evil.example/x.png' } })]);
    expect(row.imageUrl).toBeNull();
  });
});

describe('marketList', () => {
  it('caches each list for a minute', async () => {
    vi.mocked(cg.trendingPools).mockResolvedValue([pool('P1', A)]);
    const kv = new MemoryKV();
    const first = await marketList('trending', kv, () => Date.parse('2026-12-07T12:00:00Z'));
    const second = await marketList('trending', kv);
    expect(second).toEqual(first);
    expect(first.fetchedAt).toBe('2026-12-07T12:00:00.000Z');
    expect(cg.trendingPools).toHaveBeenCalledTimes(1);
    expect(cg.newPools).not.toHaveBeenCalled();
  });
});

describe('loadMarketList', () => {
  const list = { kind: 'trending' as const, rows: [], fetchedAt: '2026-12-07T12:00:00.000Z' };

  it('says the site is not set up, without calling CoinGecko, when a required variable is missing', async () => {
    const load = vi.fn();
    const r = await loadMarketList('trending', { problems: () => ['UPSTASH_REDIS_REST_URL'], load });
    expect(r).toEqual({ ok: false, reason: 'misconfigured' });
    expect(load).not.toHaveBeenCalled();
  });

  it('treats a config error thrown while loading as misconfigured, not as CoinGecko failing', async () => {
    const r = await loadMarketList('trending', { problems: () => [], load: () => Promise.reject(new ConfigError(['UPSTASH_REDIS_REST_TOKEN'])) });
    expect(r).toEqual({ ok: false, reason: 'misconfigured' });
  });

  it('reports CoinGecko as unavailable for any other failure', async () => {
    const r = await loadMarketList('trending', { problems: () => [], load: () => Promise.reject(new Error('HTTP 429')) });
    expect(r).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('returns the list when it loads', async () => {
    const r = await loadMarketList('trending', { problems: () => [], load: () => Promise.resolve(list) });
    expect(r).toEqual({ ok: true, list });
  });
});
