import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cg } from './client';

const fx = (n: string) => JSON.parse(readFileSync(join(process.cwd(), 'tests/fixtures', n), 'utf8'));
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

beforeEach(() => {
  process.env.COINGECKO_API_KEY = 'test-key';
  process.env.COINGECKO_API_PLAN = 'pro';
});
afterEach(() => vi.unstubAllGlobals());

describe('cg', () => {
  it('tokenPools sends x-cg-pro-api-key and parses fixture', async () => {
    const f = vi.fn().mockResolvedValue(ok(fx('jup.pools.json')));
    vi.stubGlobal('fetch', f);
    const pools = await cg.tokenPools('MINT_JUP');
    const [url, init] = f.mock.calls[0];
    expect(String(url)).toBe('https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/MINT_JUP/pools');
    expect(new Headers(init.headers).get('x-cg-pro-api-key')).toBe('test-key');
    expect(typeof pools[0].reserveUsd).toBe('number');
    expect(pools[0].address).toBe('POOL_001');
    expect(pools[0].dexId).toBe('meteora');
    expect(pools[0].quoteTokenId).toBe('solana_MINT_WSOL');
  });

  it('tokenInfo parses authorities and holders', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok(fx('small.info.json'))));
    const info = await cg.tokenInfo('MINT_SMALL');
    expect(info.mintAuthority).toBe('no');
    expect(info.holders?.count).toBe(492);
    expect(info.holders?.distribution.top10).toBeCloseTo(29.7657);
    expect(info.launchpadDetails?.completed).toBe(true);
  });

  it('tokenInfo keeps the record when a brand-new token has no holder distribution yet', async () => {
    const body = fx('small.info.json');
    body.data.attributes.holders.distribution_percentage = null;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok(body)));
    const info = await cg.tokenInfo('MINT_SMALL');
    expect(info.mintAuthority).toBe('no');
    expect(info.holders?.distribution.top10).toBeNull();
  });

  it('trendingPools and newPools ask for base tokens and parse the price', async () => {
    const f = vi.fn().mockImplementation(async () => ok(fx('jup.pools.json')));
    vi.stubGlobal('fetch', f);
    await cg.trendingPools();
    await cg.newPools();
    expect(String(f.mock.calls[0][0])).toContain('/onchain/networks/solana/trending_pools?include=base_token&duration=24h&page=1');
    expect(String(f.mock.calls[1][0])).toContain('/onchain/networks/solana/new_pools?include=base_token&page=1');
  });

  it('topHolders: percentage is percent, as number', async () => {
    const f = vi.fn().mockResolvedValue(ok(fx('jup.top_holders.json')));
    vi.stubGlobal('fetch', f);
    const h = await cg.topHolders('MINT_JUP');
    expect(String(f.mock.calls[0][0])).toContain('holders=40');
    expect(h[0].percentage).toBeCloseTo(24.776);
    expect(h[0].rank).toBe(1);
  });

  it('topHolders pnl option sends include_pnl_details and maps pnl fields (null when absent)', async () => {
    const f = vi.fn().mockImplementation(async () => ok(fx('jup.top_holders.json')));
    vi.stubGlobal('fetch', f);
    const h = await cg.topHolders('MINT_JUP', { pnl: true });
    expect(String(f.mock.calls[0][0])).toContain('include_pnl_details=true');
    expect(h[0].realizedPnlUsd).toBeNull();
    await cg.topHolders('MINT_JUP');
    expect(String(f.mock.calls[1][0])).not.toContain('include_pnl_details');
  });

  it('poolOhlcv accepts minute timeframe', async () => {
    const f = vi.fn().mockResolvedValue(ok(fx('jup.ohlcv_hour.json')));
    vi.stubGlobal('fetch', f);
    await cg.poolOhlcv('POOL_001', 'minute', 100);
    expect(String(f.mock.calls[0][0])).toContain('/pools/POOL_001/ohlcv/minute?limit=100');
  });

  it('holdersChart passes days and returns [date, count] points', async () => {
    const f = vi.fn().mockResolvedValue(ok(fx('jup.holders_chart.d7.json')));
    vi.stubGlobal('fetch', f);
    const pts = await cg.holdersChart('MINT_JUP', '7');
    expect(String(f.mock.calls[0][0])).toContain('holders_chart?days=7');
    expect(pts.length).toBe(463);
    expect(pts[0].t).toBe(Date.parse('2026-11-29T13:57:20.737Z'));
    expect(pts[0].count).toBe(827653);
  });

  it('poolOhlcv maps rows and uses timeframe/limit', async () => {
    const f = vi.fn().mockResolvedValue(ok(fx('jup.ohlcv_hour.json')));
    vi.stubGlobal('fetch', f);
    const c = await cg.poolOhlcv('POOL_001', 'hour', 1000);
    expect(String(f.mock.calls[0][0])).toContain('/pools/POOL_001/ohlcv/hour?limit=1000');
    expect(c[0]).toMatchObject({ t: 1796558400 * 1000, volumeUsd: 21020.26685151744 });
    expect(c[0].close).toBeCloseTo(0.2070478849680463);
  });

  it('poolTrades pages by cursor up to maxPages with trading_period', async () => {
    const page = fx('jup.trades.json'); // next_cursor: CURSOR_REDACTED
    const last = { ...page, meta: { next_cursor: null } };
    const f = vi
      .fn()
      .mockResolvedValueOnce(ok(page))
      .mockResolvedValueOnce(ok(last));
    vi.stubGlobal('fetch', f);
    const trades = await cg.poolTrades('POOL_001', { tradingPeriod: '1d' });
    expect(f).toHaveBeenCalledTimes(2);
    const u1 = new URL(String(f.mock.calls[0][0]));
    expect(u1.searchParams.get('trading_period')).toBe('1d');
    expect(u1.searchParams.get('per_page')).toBe('300');
    expect(u1.searchParams.get('cursor')).toBeNull();
    expect(new URL(String(f.mock.calls[1][0])).searchParams.get('cursor')).toBe('CURSOR_REDACTED');
    expect(trades.length).toBe(page.data.length * 2);
    expect(trades[0]).toMatchObject({ kind: 'sell', wallet: 'WALLET_087', fromToken: 'MINT_JUP', toToken: 'MINT_WSOL' });
    expect(typeof trades[0].volumeUsd).toBe('number');
    expect(typeof trades[0].t).toBe('number');
  });

  it('poolTrades defaults to maxPages 4', async () => {
    const page = fx('jup.trades.json');
    const f = vi.fn().mockImplementation(async () => ok(page));
    vi.stubGlobal('fetch', f);
    await cg.poolTrades('POOL_001');
    expect(f).toHaveBeenCalledTimes(4);
    await cg.poolTrades('POOL_001', { maxPages: 2 });
    expect(f).toHaveBeenCalledTimes(6);
  });

  it('tokenTrades keeps pool_address and pool_dex', async () => {
    const page = fx('jup.token_trades.json');
    const f = vi.fn().mockResolvedValue(ok({ ...page, meta: { next_cursor: null } }));
    vi.stubGlobal('fetch', f);
    const t = await cg.tokenTrades('MINT_JUP');
    expect(String(f.mock.calls[0][0])).toContain('/tokens/MINT_JUP/trades');
    expect(t[0].poolAddress).toBe('POOL_004');
    expect(t[0].poolDex).toBe('zerofi');
  });

  it('walletTrades handles the empty fixture', async () => {
    const f = vi.fn().mockResolvedValue(ok(fx('wallet.trades.json')));
    vi.stubGlobal('fetch', f);
    expect(await cg.walletTrades('WALLET_001')).toEqual([]);
    expect(String(f.mock.calls[0][0])).toContain('/onchain/networks/solana/wallets/WALLET_001/trades');
  });

  it('walletTrades passes token filter and no trading_period', async () => {
    const f = vi.fn().mockResolvedValue(ok(fx('wallet.trades.json')));
    vi.stubGlobal('fetch', f);
    await cg.walletTrades('WALLET_001', { token: 'MINT_JUP' });
    const u = new URL(String(f.mock.calls[0][0]));
    expect(u.searchParams.get('token')).toBe('MINT_JUP');
    expect(u.searchParams.has('trading_period')).toBe(false);
  });

  it('poolDetails requests breakdown and parses volumes and lock', async () => {
    const f = vi.fn().mockResolvedValue(ok(fx('pool.details.json')));
    vi.stubGlobal('fetch', f);
    const d = await cg.poolDetails('POOL_001');
    const u = new URL(String(f.mock.calls[0][0]));
    expect(u.pathname).toBe('/api/v3/onchain/networks/solana/pools/POOL_001');
    expect(u.searchParams.get('include_volume_breakdown')).toBe('true');
    expect(u.searchParams.get('include_composition')).toBe('true');
    expect(d.buyVolumeUsd?.h24).toBe(21000);
    expect(d.sellVolumeUsd?.h24).toBe(29000);
    expect(d.lockedLiquidityPct).toBeCloseTo(99.82);
  });

  it('poolDetails tolerates missing breakdown and null lock', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok({ data: { attributes: { locked_liquidity_percentage: null } } })));
    const d = await cg.poolDetails('P');
    expect(d.buyVolumeUsd).toBeNull();
    expect(d.lockedLiquidityPct).toBeNull();
  });

  it('searchPools parses search fixture', async () => {
    const f = vi.fn().mockResolvedValue(ok(fx('search.pools.json')));
    vi.stubGlobal('fetch', f);
    const p = await cg.searchPools('bonk');
    const u = new URL(String(f.mock.calls[0][0]));
    expect(u.pathname).toBe('/api/v3/onchain/search/pools');
    expect(u.searchParams.get('query')).toBe('bonk');
    expect(u.searchParams.get('network')).toBe('solana');
    expect(u.searchParams.get('include')).toBe('base_token');
    expect(p[0].baseToken).toEqual({ name: 'Bonk', symbol: 'BONK' });
    expect(p[0].address).toBe('POOL_030');
    expect(p[0].baseTokenId).toBe('solana_MINT_012');
  });

  it('tokensMulti joins addresses', async () => {
    const f = vi.fn().mockResolvedValue(ok({ data: [{ id: 'solana_A', type: 'token', attributes: { address: 'A', name: 'A', symbol: 'A', price_usd: '1.5', market_cap_usd: null, fdv_usd: '10', total_reserve_in_usd: '5' } }] }));
    vi.stubGlobal('fetch', f);
    const t = await cg.tokensMulti(['A', 'B']);
    expect(String(f.mock.calls[0][0])).toContain('/tokens/multi/A%2CB');
    expect(t[0].priceUsd).toBe(1.5);
    expect(t[0].marketCapUsd).toBeNull();
  });

  it('url-encodes path params', async () => {
    const f = vi.fn().mockResolvedValue(ok(fx('jup.pools.json')));
    vi.stubGlobal('fetch', f);
    await cg.tokenPools('a/b');
    expect(String(f.mock.calls[0][0])).toContain('tokens/a%2Fb/pools');
  });
});
