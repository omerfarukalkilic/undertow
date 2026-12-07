import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collectTokenData } from './collect';
import { detectEvents } from './signals/events';
import { snapshotSignals } from './signals/snapshot';
import { EvidenceStore } from './evidence';
import type { RpcLike } from './solana/rpc';
import { TOKEN_PROGRAM } from './solana/rpc';

const fx = (n: string) => JSON.parse(readFileSync(join(process.cwd(), 'tests/fixtures', n), 'utf8'));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const mintAccount = {
  owner: TOKEN_PROGRAM,
  data: { parsed: { type: 'mint', info: { mintAuthority: null, freezeAuthority: null, decimals: 6, supply: '1000' } } },
};
const rpcWith = (value: unknown = mintAccount) => {
  const getAccountInfo = vi.fn(() => ({ send: async () => ({ value }) }));
  return { rpc: { getAccountInfo, getTokenAccountsByOwner: vi.fn() } as unknown as RpcLike, getAccountInfo };
};

// route by exact CoinGecko endpoint; `over` overrides a route (keys below) with a Response factory
type Route = 'pools' | 'info' | 'top_holders' | 'holders_chart' | 'ohlcv' | 'pool_trades' | 'pool_details' | 'wallet_trades';
function routeOf(path: string): Route {
  if (/\/tokens\/[^/]+\/pools$/.test(path)) return 'pools';
  if (path.endsWith('/info')) return 'info';
  if (path.endsWith('/top_holders')) return 'top_holders';
  if (path.endsWith('/holders_chart')) return 'holders_chart';
  if (path.includes('/ohlcv/')) return 'ohlcv';
  if (path.includes('/wallets/') && path.endsWith('/trades')) return 'wallet_trades';
  if (path.endsWith('/trades')) return 'pool_trades';
  if (/\/pools\/[^/]+$/.test(path)) return 'pool_details';
  throw new Error(`unrouted ${path}`);
}

function router(over: Partial<Record<Route, () => Response>> = {}) {
  const info = fx('jup.info.json');
  info.data.attributes.developer_address = 'WALLET_DEV';
  info.data.attributes.developer_holding_percentage = '3.5';
  const routes: Record<Route, () => Response> = {
    pools: () => json(fx('jup.pools.json')),
    info: () => json(info),
    top_holders: () => json(fx('jup.top_holders.json')),
    holders_chart: () => json(fx('jup.holders_chart.json')),
    ohlcv: () => json(fx('jup.ohlcv_hour.json')),
    pool_trades: () => json({ ...fx('jup.trades.json'), meta: { next_cursor: null } }),
    wallet_trades: () => json({ ...fx('jup.trades.json'), meta: { next_cursor: null } }),
    pool_details: () => json(fx('pool.details.json')),
    ...over,
  };
  return vi.fn(async (url: unknown) => routes[routeOf(new URL(String(url)).pathname)]());
}

beforeEach(() => {
  process.env.COINGECKO_API_KEY = 'test-key';
  process.env.COINGECKO_API_PLAN = 'pro';
});
afterEach(() => vi.unstubAllGlobals());

describe('collectTokenData', () => {
  it('builds snapshot from fixtures and every sub-record has an evidenceId resolvable in store', async () => {
    const f = router();
    vi.stubGlobal('fetch', f);
    const store = new EvidenceStore();
    const s = await collectTokenData('MINT_JUP', store, { rpc: rpcWith().rpc });

    expect(Object.values(s.availability)).toEqual(Array(9).fill('ok'));
    expect(s.pools.length).toBeGreaterThan(0);
    expect(s.developer).toEqual({ address: 'WALLET_DEV', holdingPct: 3.5 });

    const records = [...s.pools, s.info, s.topHolders, s.holdersHistory, s.trades, s.ohlcvHour, s.poolDetails, s.devTrades, s.mintInfo];
    for (const r of records) {
      expect(r).toBeDefined();
      expect(store.get(r!.evidenceId)).toBeDefined();
    }
    // path conventions
    expect(store.resolveNumber(s.pools[0].evidenceId, 'reserveUsd')).toBe(s.pools[0].reserveUsd);
    expect(store.resolveNumber(s.topHolders!.evidenceId, 'items.0.percentage')).toBeCloseTo(24.776);
    expect(store.resolveNumber(s.poolDetails!.evidenceId, 'sellVolumeUsd.h24')).toBe(29000);
    expect(store.resolveNumber(s.mintInfo!.evidenceId, 'supply')).toBe(1000);
    expect(store.resolveNumber(s.info!.evidenceId, 'developerHoldingPercent')).toBe(3.5);

    // trades/ohlcv/details use the main pool only
    const urls = f.mock.calls.map((c) => String(c[0]));
    const top = [...s.pools].sort((a, b) => b.reserveUsd - a.reserveUsd)[0].address;
    expect(urls.filter((u) => u.includes('/trades') && !u.includes('/wallets/')).every((u) => u.includes(`/pools/${top}/trades`))).toBe(true);
    const walletUrl = new URL(urls.find((u) => u.includes('/wallets/'))!);
    expect(walletUrl.searchParams.get('token')).toBe('MINT_JUP');
    const chart = urls.find((u) => u.includes('/holders_chart'))!;
    expect(new URL(chart).searchParams.get('days')).toBe('7');
  });

  it("plan error on topHolders marks availability.topHolders='plan' and still resolves", async () => {
    vi.stubGlobal(
      'fetch',
      router({ top_holders: () => json({ status: { error_code: 10005, error_message: 'Plan Restricted' } }, 403) }),
    );
    const s = await collectTokenData('MINT_JUP', new EvidenceStore(), { rpc: rpcWith().rpc });
    expect(s.availability.topHolders).toBe('plan');
    expect(s.topHolders).toBeUndefined();
    expect(s.availability.pools).toBe('ok');
  });

  it("token with zero pools returns pools=[] and availability.pools='ok'", async () => {
    vi.stubGlobal('fetch', router({ pools: () => json({ data: [] }) }));
    const store = new EvidenceStore();
    const s = await collectTokenData('MINT_JUP', store, { rpc: rpcWith().rpc });
    expect(s.pools).toEqual([]);
    expect(s.poolsEvidenceId).toBeDefined();
    expect(store.get(s.poolsEvidenceId!)?.value).toEqual({ items: [] });
    expect(s.availability.pools).toBe('ok');
    expect(s.availability.trades).toBe('not_found');
  });

  it('quick mode makes exactly the pools, info and mint calls', async () => {
    const f = router();
    vi.stubGlobal('fetch', f);
    const { rpc, getAccountInfo } = rpcWith();
    const s = await collectTokenData('MINT_JUP', new EvidenceStore(), { quick: true, rpc });
    expect(f).toHaveBeenCalledTimes(2);
    const paths = f.mock.calls.map((c) => new URL(String(c[0])).pathname);
    expect(paths.some((p) => p.endsWith('/pools'))).toBe(true);
    expect(paths.some((p) => p.endsWith('/info'))).toBe(true);
    expect(getAccountInfo).toHaveBeenCalledTimes(1);
    expect(s.availability).toMatchObject({
      pools: 'ok', info: 'ok', mintInfo: 'ok',
      topHolders: 'skipped', holdersHistory: 'skipped', trades: 'skipped', ohlcv: 'skipped', poolDetails: 'skipped', devTrades: 'skipped',
    });
  });

  it('throws not_found when pools, info and mint are all not_found', async () => {
    vi.stubGlobal('fetch', router({ pools: () => json({}, 404), info: () => json({}, 404) }));
    await expect(collectTokenData('MINT_JUP', new EvidenceStore(), { rpc: rpcWith(null).rpc })).rejects.toMatchObject({
      kind: 'not_found',
    });
  });

  it("devTrades is 'not_found' when the token has no developer address", async () => {
    const info = fx('jup.info.json');
    info.data.attributes.developer_address = null;
    vi.stubGlobal('fetch', router({ info: () => json(info) }));
    const s = await collectTokenData('MINT_JUP', new EvidenceStore(), { rpc: rpcWith().rpc });
    expect(s.availability.devTrades).toBe('not_found');
    expect(s.developer).toBeUndefined();
  });

  it('a failing source degrades to error without throwing', async () => {
    vi.stubGlobal('fetch', router({ ohlcv: () => json({}, 400) }));
    const s = await collectTokenData('MINT_JUP', new EvidenceStore(), { rpc: rpcWith().rpc });
    expect(s.availability.ohlcv).toBe('error');
    expect(s.availability.trades).toBe('ok');
  });

  it('logs each rejected source once with its kind and message (no key, no RPC URL)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      vi.stubGlobal('fetch', router({ ohlcv: () => json({}, 400), info: () => json({}, 401) }));
      const failingRpc = {
        getAccountInfo: () => ({ send: async () => Promise.reject(new Error('connect to https://rpc.example/?api-key=SECRETKEY failed')) }),
      } as unknown as RpcLike;
      const s = await collectTokenData('MINT_JUP', new EvidenceStore(), { rpc: failingRpc });
      expect(s.availability.info).toBe('error');
      const lines = err.mock.calls.map((c) => c.map(String).join(' '));
      expect(lines.filter((l) => l.includes('[collect] info'))).toHaveLength(1);
      expect(lines.some((l) => l.includes('[collect] ohlcv') && l.includes('upstream'))).toBe(true);
      expect(lines.some((l) => l.includes('[collect] mintInfo'))).toBe(true);
      // devTrades inherits the info failure without its own call: not logged as a separate rejection
      expect(lines.some((l) => l.includes('[collect] devTrades'))).toBe(false);
      const all = lines.join('\n');
      expect(all).not.toContain('test-key');
      expect(all).not.toContain('SECRETKEY');
      expect(all).not.toContain('rpc.example');
    } finally {
      err.mockRestore();
    }
  });
});

// The mint is the QUOTE token of its main pool (OTHER / JUP): the API labels trades and buy/sell volumes
// from OTHER's side, so a purchase of JUP arrives as kind "sell".
describe('collectTokenData: mint on the quote side of the top pool', () => {
  function quoteRouter() {
    const pools = fx('jup.pools.json');
    const top = structuredClone(pools.data[0]);
    top.id = 'solana_POOL_Q';
    top.attributes.address = 'POOL_Q';
    top.attributes.name = 'OTHER / JUP';
    top.attributes.reserve_in_usd = '1000000';
    top.relationships.base_token.data.id = 'solana_MINT_OTHER';
    top.relationships.quote_token.data.id = 'solana_MINT_JUP';
    const trade = structuredClone(fx('jup.trades.json').data[0]);
    Object.assign(trade.attributes, {
      block_timestamp: new Date(Date.now() - 3_600_000).toISOString(),
      kind: 'sell', // OTHER sent, JUP received: a JUP buy
      from_token_address: 'MINT_OTHER',
      to_token_address: 'MINT_JUP',
      volume_in_usd: '200000', // 20% of liquidity: a high large_sell if misread
    });
    return router({
      pools: () => json({ data: [top] }),
      pool_trades: () => json({ data: [trade], meta: { next_cursor: null } }),
    });
  }

  it('asks for the mint side, re-labels trades from the mint and swaps buy/sell volumes', async () => {
    const f = quoteRouter();
    vi.stubGlobal('fetch', f);
    const s = await collectTokenData('MINT_JUP', new EvidenceStore(), { rpc: rpcWith().rpc });

    const urls = f.mock.calls.map(([u]) => new URL(String(u)));
    const trades = urls.find((u) => u.pathname.endsWith('/pools/POOL_Q/trades'))!;
    const ohlcv = urls.find((u) => u.pathname.includes('/pools/POOL_Q/ohlcv/'))!;
    expect(trades.searchParams.get('token')).toBe('MINT_JUP');
    expect(ohlcv.searchParams.get('token')).toBe('MINT_JUP');

    expect(s.trades!.items.map((t) => t.kind)).toEqual(['buy']);
    // pool.details.json: buy 21000 / sell 29000 from the base (OTHER) side
    expect(s.poolDetails!.buyVolumeUsd!.h24).toBe(29000);
    expect(s.poolDetails!.sellVolumeUsd!.h24).toBe(21000);
  });

  it('a JUP purchase is not reported as a large sell', async () => {
    vi.stubGlobal('fetch', quoteRouter());
    const s = await collectTokenData('MINT_JUP', new EvidenceStore(), { rpc: rpcWith().rpc });
    const { events } = detectEvents(s);
    expect(events.filter((e) => e.kind === 'large_sell' || e.kind === 'repeated_sells')).toEqual([]);
  });
});

describe('main pool selection', () => {
  it('a pool with a huge reserve and little volume is not the one whose trades and candles are read', async () => {
    const pools = fx('jup.pools.json');
    const spoof = structuredClone(pools.data[0]);
    spoof.id = 'solana_POOL_SPOOF';
    spoof.attributes.address = 'POOL_SPOOF';
    spoof.attributes.name = 'SCAM / JUP';
    spoof.attributes.reserve_in_usd = '9000000000';
    spoof.attributes.volume_usd.h24 = '1000';
    const f = router({ pools: () => json({ data: [spoof, ...pools.data] }) });
    vi.stubGlobal('fetch', f);
    const s = await collectTokenData('MINT_JUP', new EvidenceStore(), { rpc: rpcWith().rpc });
    const read = f.mock.calls.map(([u]) => new URL(String(u)).pathname).filter((x) => /\/pools\/[^/]+\/(trades|ohlcv)/.test(x));
    expect(read.some((x) => x.includes('POOL_SPOOF'))).toBe(false);
    expect(read.some((x) => x.includes('/pools/POOL_001/'))).toBe(true);
    expect(snapshotSignals(s).find((x) => x.id === 'pool_age')!.evidence).toEqual([s.pools.find((x) => x.address === 'POOL_001')!.evidenceId]);
  });
});

describe('name fallback when token info is unavailable', () => {
  it("names the token from its side of the first pool, not the pool's left side", async () => {
    const pools = fx('jup.pools.json');
    const met = pools.data.find((p: { attributes: { name: string } }) => p.attributes.name === 'MET / JUP');
    vi.stubGlobal('fetch', router({
      pools: () => json({ data: [met, ...pools.data.filter((p: unknown) => p !== met)] }),
      info: () => json({ errors: [{ status: '404' }] }, 404),
    }));
    const s = await collectTokenData('MINT_JUP', new EvidenceStore(), { rpc: rpcWith().rpc });
    expect(s.pools[0].name).toBe('MET / JUP');
    expect(s.name).toBe('JUP');
  });
});

describe('price_move with the mint on the quote side', () => {
  it('uses the mint-priced hourly candles, not the base token priceChange', async () => {
    const pools = fx('jup.pools.json');
    const top = structuredClone(pools.data[0]);
    top.relationships.base_token.data.id = 'solana_MINT_OTHER';
    top.relationships.quote_token.data.id = 'solana_MINT_JUP';
    top.attributes.price_change_percentage.h24 = '900'; // OTHER's move: must not be used
    vi.stubGlobal('fetch', router({ pools: () => json({ data: [top] }) }));
    const s = await collectTokenData('MINT_JUP', new EvidenceStore(), { rpc: rpcWith().rpc });
    const c = s.ohlcvHour!.items;
    const now = c[0].t + 3_600_000;
    const sig = snapshotSignals(s, now).find((x) => x.id === 'price_move')!;
    const prev = c.find((x) => x.t + 3_600_000 <= now - 86_400_000)!;
    expect(sig.evidence).toEqual([s.ohlcvHour!.evidenceId]);
    expect(sig.value).toBeCloseTo(Math.abs((c[0].close / prev.close - 1) * 100));
    expect(sig.value).not.toBe(900);
  });
});
