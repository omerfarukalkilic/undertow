import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryKV } from '@/lib/store/kv';

// The real env module runs here (no getEnv mock): this exercises the production config gate in guard().
const h = vi.hoisted(() => ({
  kv: { current: undefined as unknown },
  searchTokens: vi.fn(),
  quickCheck: vi.fn(),
  analyzeToken: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, set: () => {} }) }));
vi.mock('@/lib/store/kv', async (orig) => ({ ...(await orig<typeof import('@/lib/store/kv')>()), getKV: () => h.kv.current }));
vi.mock('@/lib/search', () => ({ searchTokens: h.searchTokens }));
vi.mock('@/lib/wallet-scan', () => ({ quickCheck: h.quickCheck }));
vi.mock('@/lib/analyze', () => ({ analyzeToken: h.analyzeToken, readCachedAnalysis: async () => null }));

const HOST = 'app.example.com';
const ADDR = 'So11111111111111111111111111111111111111112';
const FULL = {
  COINGECKO_API_KEY: 'cg-secret-value',
  ANTHROPIC_API_KEY: 'an-secret-value',
  SOLANA_RPC_URL: 'https://rpc-secret-value.example',
  UPSTASH_REDIS_REST_URL: 'https://upstash-secret-value.example',
  UPSTASH_REDIS_REST_TOKEN: 'upstash-token-secret-value',
  APP_DOMAIN: HOST,
  SESSION_SECRET: 'session-secret-value-'.padEnd(40, 'x'),
};
const ALL_KEYS = Object.keys(FULL);

async function load(env: Record<string, string>, nodeEnv: string) {
  vi.resetModules();
  for (const k of ALL_KEYS) vi.stubEnv(k, '');
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  vi.stubEnv('NODE_ENV', nodeEnv);
  return {
    search: (await import('./search/route')).GET,
    scan: (await import('./scan/route')).POST,
    analyze: (await import('./analyze/route')).POST,
    session: (await import('./session/route')).GET,
  };
}

const get = (path: string) => new Request(`https://${HOST}${path}`, { headers: { host: HOST, 'x-real-ip': '9.9.9.9' } });
const post = (path: string, body: unknown) =>
  new Request(`https://${HOST}${path}`, {
    method: 'POST',
    headers: { host: HOST, 'content-type': 'application/json', 'x-real-ip': '9.9.9.9' },
    body: JSON.stringify(body),
  });

let err: { mock: { calls: unknown[][] }; mockClear(): void; mockRestore(): void };
beforeEach(() => {
  h.kv.current = new MemoryKV();
  h.searchTokens.mockReset().mockResolvedValue([]);
  h.quickCheck.mockReset().mockResolvedValue({ items: [], truncated: false });
  h.analyzeToken.mockReset();
  err = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  err.mockRestore();
});

const logged = () => err.mock.calls.map((c: unknown[]) => c.map(String).join(' ')).join('\n');

describe('production config gate', () => {
  it('each missing variable → 503 misconfigured on every route; the log names it without any value', async () => {
    for (const k of ALL_KEYS) {
      err.mockClear();
      const { search, scan, analyze, session } = await load(Object.fromEntries(Object.entries(FULL).filter(([n]) => n !== k)), 'production');
      for (const res of [await search(get('/api/search?q=bonk')), await scan(post('/api/scan', { address: ADDR })), await analyze(post('/api/analyze', { mint: ADDR })), await session(get('/api/session'))]) {
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ error: 'misconfigured' });
      }
      expect(logged()).toContain(k);
      for (const v of Object.values(FULL)) expect(logged()).not.toContain(v);
    }
    expect(h.searchTokens).not.toHaveBeenCalled();
    expect(h.quickCheck).not.toHaveBeenCalled();
    expect(h.analyzeToken).not.toHaveBeenCalled();
  });

  it('logs the same problem once, not per request', async () => {
    const { search } = await load({ ...FULL, SOLANA_RPC_URL: '' }, 'production');
    await search(get('/api/search?q=bonk'));
    await search(get('/api/search?q=bonk'));
    expect(err).toHaveBeenCalledTimes(1);
  });

  it('a fully configured production deploy passes the gate', async () => {
    const { search } = await load(FULL, 'production');
    expect((await search(get('/api/search?q=bonk'))).status).toBe(200);
    expect(err).not.toHaveBeenCalled();
  });
});

describe('dev without optional services', () => {
  const DEV = { COINGECKO_API_KEY: 'k' };

  it('search and the anonymous scan work without SESSION_SECRET, Upstash, RPC or LLM key', async () => {
    const { search, scan } = await load(DEV, 'development');
    expect((await search(get('/api/search?q=bonk'))).status).toBe(200);
    const res = await scan(post('/api/scan', { address: ADDR }));
    expect(res.status).toBe(200);
    expect(h.quickCheck).toHaveBeenCalledWith(ADDR);
  });

  it('session routes without SESSION_SECRET → 503 misconfigured naming SESSION_SECRET (not a bare 500)', async () => {
    const { analyze, session } = await load(DEV, 'development');
    for (const res of [await analyze(post('/api/analyze', { mint: ADDR })), await session(get('/api/session'))]) {
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: 'misconfigured' });
    }
    expect(logged()).toContain('SESSION_SECRET');
    expect(h.analyzeToken).not.toHaveBeenCalled();
  });
});
