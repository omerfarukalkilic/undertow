import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { vi } from 'vitest';
import type { TokenSnapshot } from '@/lib/collect';
import { collectTokenData } from '@/lib/collect';
import { EvidenceStore } from '@/lib/evidence';
import type { RpcLike } from '@/lib/solana/rpc';
import { TOKEN_PROGRAM } from '@/lib/solana/rpc';

// JUP snapshot built through collectTokenData with mocked fetch/rpc. Stubs the global fetch:
// callers must `vi.unstubAllGlobals()` afterwards.
const fx = (n: string) => JSON.parse(readFileSync(join(process.cwd(), 'tests/fixtures', n), 'utf8'));
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

export async function buildJupSnapshot(): Promise<TokenSnapshot> {
  process.env.COINGECKO_API_KEY = 'test-key';
  process.env.COINGECKO_API_PLAN = 'pro';
  const info = fx('jup.info.json');
  info.data.attributes.developer_address = 'WALLET_DEV';
  info.data.attributes.developer_holding_percentage = '3.5';
  vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
    const p = new URL(String(url)).pathname;
    if (/\/tokens\/[^/]+\/pools$/.test(p)) return json(fx('jup.pools.json'));
    if (p.endsWith('/info')) return json(info);
    if (p.endsWith('/top_holders')) return json(fx('jup.top_holders.json'));
    if (p.endsWith('/holders_chart')) return json(fx('jup.holders_chart.d7.json'));
    if (p.includes('/ohlcv/')) return json(fx('jup.ohlcv_hour.json'));
    if (/\/wallets\/[^/]+\/trades$/.test(p)) return json(fx('wallet.trades.json')); // developer made no trades
    if (p.endsWith('/trades')) return json({ ...fx('jup.trades.json'), meta: { next_cursor: null } });
    if (/\/pools\/[^/]+$/.test(p)) return json(fx('pool.details.json'));
    throw new Error(`unrouted ${p}`);
  }));
  const mint = { owner: TOKEN_PROGRAM, data: { parsed: { type: 'mint', info: { mintAuthority: null, freezeAuthority: null, decimals: 6, supply: '1000' } } } };
  const rpc = { getAccountInfo: vi.fn(() => ({ send: async () => ({ value: mint }) })), getTokenAccountsByOwner: vi.fn() } as unknown as RpcLike;
  return collectTokenData('MINT_JUP', new EvidenceStore(), { rpc });
}
