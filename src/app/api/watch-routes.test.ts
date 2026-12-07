import { generateKeyPairSigner } from '@solana/kit';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryKV } from '@/lib/store/kv';

const h = vi.hoisted(() => ({
  kv: { current: undefined as unknown },
  wallet: { current: null as string | null },
  env: { current: {} as Record<string, unknown> },
  compute: { calls: [] as string[], fail: false },
}));
vi.mock('@/lib/env', () => ({ getEnv: () => h.env.current, configProblems: () => [] }));
vi.mock('@/lib/store/kv', async (orig) => ({ ...(await orig<typeof import('@/lib/store/kv')>()), getKV: () => h.kv.current }));
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), connection: async () => {} }));
vi.mock('@/lib/auth/session', () => ({ getSessionWallet: async () => h.wallet.current }));
// code-only signals without CoinGecko
vi.mock('@/lib/analyze', () => ({
  computeSignals: async (mint: string) => {
    h.compute.calls.push(mint);
    if (h.compute.fail) throw new Error('upstream');
    const s = (id: string) => ({ id, status: 'ok', severity: 'none', value: null, summary: id, evidence: [] });
    return { snapshot: { name: `Name ${mint.slice(0, 4)}`, symbol: 'TKN' }, level: 'Low', signals: [s('mint_authority'), s('freeze_authority'), s('liquidity')], events: [] };
  },
}));

import { GET as cronGET } from './cron/watch/route';
import { POST as feedbackPOST } from './inbox/feedback/route';
import { POST as checkPOST } from './watch/check/route';
import { DELETE as watchDELETE, GET as watchGET, POST as watchPOST } from './watch/route';

const HOST = 'localhost:3000';
let WALLET: string;
let MINTS: string[];
beforeAll(async () => {
  [WALLET, ...MINTS] = await Promise.all(Array.from({ length: 16 }, (_, i) => i).map(async () => (await generateKeyPairSigner()).address as string));
});

const req = (path: string, body?: unknown, method = 'POST', headers: Record<string, string> = {}) =>
  new Request(`http://${HOST}${path}`, {
    method,
    headers: { host: HOST, 'content-type': 'application/json', 'x-real-ip': '9.9.9.9', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  h.kv.current = new MemoryKV();
  h.wallet.current = WALLET;
  h.env.current = { CRON_SECRET: 'cron-secret-for-tests' };
  h.compute.calls = [];
  h.compute.fail = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('/api/watch', () => {
  it('401 signed out on every method', async () => {
    h.wallet.current = null;
    expect((await watchGET(req('/api/watch', undefined, 'GET'))).status).toBe(401);
    expect((await watchPOST(req('/api/watch', { mint: MINTS[0] }))).status).toBe(401);
    expect((await watchDELETE(req('/api/watch', { mint: MINTS[0] }, 'DELETE'))).status).toBe(401);
  });

  it('400 on a bad mint', async () => {
    expect((await watchPOST(req('/api/watch', { mint: 'nope' }))).status).toBe(400);
  });

  it('add sets name and a first baseline; Free stops at 3 with 403 limit; delete removes', async () => {
    for (const m of MINTS.slice(0, 3)) expect((await watchPOST(req('/api/watch', { mint: m }))).status).toBe(200);
    const full = await watchPOST(req('/api/watch', { mint: MINTS[3] }));
    expect(full.status).toBe(403);
    expect(await full.json()).toEqual({ error: 'limit', limit: 3 });

    const view = await (await watchGET(req('/api/watch', undefined, 'GET'))).json();
    expect(view).toMatchObject({ plan: 'free', limit: 3, inbox: { items: [], unread: 0 } });
    expect(view.tokens).toHaveLength(3);
    expect(view.tokens[0]).toMatchObject({ mint: MINTS[0], name: `Name ${MINTS[0].slice(0, 4)}`, level: 'Low' });

    const del = await watchDELETE(req('/api/watch', { mint: MINTS[0] }, 'DELETE'));
    expect(await del.json()).toEqual({ watching: MINTS.slice(1, 3) });
  });

  it('a failed first check still adds the token, without a level', async () => {
    h.compute.fail = true;
    expect((await watchPOST(req('/api/watch', { mint: MINTS[0] }))).status).toBe(200);
    h.compute.fail = false;
    const view = await (await watchGET(req('/api/watch', undefined, 'GET'))).json();
    expect(view.tokens[0]).toMatchObject({ mint: MINTS[0], name: `Name ${MINTS[0].slice(0, 4)}` }); // checked again on open (Free)
  });
});

describe('fetch cost of wallet-started checks', () => {
  let ip = 0;
  const fromNewIp = (path: string, body?: unknown, method = 'POST') => req(path, body, method, { 'x-real-ip': `10.0.0.${++ip}` });

  it('a full list answers 403 without fetching market data', async () => {
    for (const m of MINTS.slice(0, 3)) await watchPOST(req('/api/watch', { mint: m }));
    h.compute.calls = [];
    expect((await watchPOST(req('/api/watch', { mint: MINTS[3] }))).status).toBe(403);
    expect(h.compute.calls).toEqual([]);
  });

  it('Free fetches at most 10 different tokens a day; past that a token is added but not fetched, Check now says so', async () => {
    for (const m of MINTS.slice(0, 10)) {
      expect((await watchPOST(fromNewIp('/api/watch', { mint: m }))).status).toBe(200);
      await watchDELETE(fromNewIp('/api/watch', { mint: m }, 'DELETE'));
    }
    expect(h.compute.calls).toHaveLength(10);
    expect((await watchPOST(fromNewIp('/api/watch', { mint: MINTS[10] }))).status).toBe(200);
    expect(h.compute.calls).toHaveLength(10);
    for (let i = 0; i < 2; i++) {
      const r = await checkPOST(fromNewIp('/api/watch/check', { mint: MINTS[10] }));
      expect(r.status).toBe(429);
      expect(await r.json()).toEqual({ error: 'daily_limit' });
    }
    // a token fetched today is not counted again
    expect((await watchPOST(fromNewIp('/api/watch', { mint: MINTS[0] }))).status).toBe(200);
  });
});

describe('POST /api/watch/check', () => {
  it('a busy inbox does not lock the user out for 15 minutes', async () => {
    await watchPOST(req('/api/watch', { mint: MINTS[0] }));
    const kv = h.kv.current as MemoryKV;
    // a change waiting to be pushed, while the inbox lock is held (the daily job writing)
    await kv.set(`watchbase:${WALLET}:${MINTS[0]}`, { at: '2026-01-01T00:00:00.000Z', level: 'Low', signals: {}, events: [] });
    await kv.set(`watchsnap:${MINTS[0]}`, { baseline: { at: '2026-12-07T00:00:00.000Z', level: 'High', signals: {}, events: [] }, name: null, symbol: null });
    await kv.set(`inboxlock:${WALLET}`, 'held', { ttlSec: 10 });
    expect((await checkPOST(req('/api/watch/check', { mint: MINTS[0] }))).status).toBe(500);
    await kv.del(`inboxlock:${WALLET}`);
    expect((await checkPOST(req('/api/watch/check', { mint: MINTS[0] }))).status).toBe(200);
  });

  it('a failed check does not lock the user out for 15 minutes', async () => {
    await watchPOST(req('/api/watch', { mint: MINTS[0] }));
    await (h.kv.current as MemoryKV).del(`watchsnap:${MINTS[0]}`);
    h.compute.fail = true;
    expect((await checkPOST(req('/api/watch/check', { mint: MINTS[0] }))).status).toBe(502);
    h.compute.fail = false;
    expect((await checkPOST(req('/api/watch/check', { mint: MINTS[0] }))).status).toBe(200);
  });

  it('404 for a token not watched; once per 15 minutes per token', async () => {
    expect((await checkPOST(req('/api/watch/check', { mint: MINTS[0] }))).status).toBe(404);
    await watchPOST(req('/api/watch', { mint: MINTS[0] }));
    const ok = await checkPOST(req('/api/watch/check', { mint: MINTS[0] }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ checked: 1, failed: 0, notified: 0 });
    expect((await checkPOST(req('/api/watch/check', { mint: MINTS[0] }))).status).toBe(429);
  });
});

describe('POST /api/inbox/feedback', () => {
  it('validates and logs one line without the full wallet', async () => {
    expect((await feedbackPOST(req('/api/inbox/feedback', { id: 'x' }))).status).toBe(400);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await feedbackPOST(req('/api/inbox/feedback', { id: 'M:2026', useful: true }))).status).toBe(200);
    const line = JSON.parse(String(log.mock.calls.at(-1)![0]));
    expect(line).toMatchObject({ evt: 'inbox_feedback', id: 'M:2026', useful: true });
    expect(line.wallet).not.toBe(WALLET);
  });
});

describe('GET /api/cron/watch', () => {
  const cron = (auth?: string) => req('/api/cron/watch', undefined, 'GET', auth ? { authorization: auth } : {});
  it('503 when CRON_SECRET is unset, 401 without the right bearer', async () => {
    h.env.current = {};
    expect((await cronGET(cron('Bearer x'))).status).toBe(503);
    h.env.current = { CRON_SECRET: 'cron-secret-for-tests' };
    expect((await cronGET(cron())).status).toBe(401);
    expect((await cronGET(cron('Bearer wrong-secret-for-test'))).status).toBe(401);
  });
  it('runs with the right bearer and reports a summary', async () => {
    const res = await cronGET(cron('Bearer cron-secret-for-tests'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ wallets: 0, failedWallets: 0, mints: 0, skippedMints: 0, failedMints: 0, notified: 0 });
  });
});
