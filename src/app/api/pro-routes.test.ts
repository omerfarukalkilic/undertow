import { generateKeyPairSigner, getBase58Decoder } from '@solana/kit';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryKV } from '@/lib/store/kv';

const h = vi.hoisted(() => ({
  kv: { current: undefined as unknown },
  wallet: { current: null as string | null },
  env: { current: {} as Record<string, unknown> },
  tx: { current: null as unknown },
  rpcThrows: { current: false },
}));
vi.mock('@/lib/env', () => ({ getEnv: () => h.env.current, configProblems: () => [] }));
vi.mock('@/lib/store/kv', async (orig) => ({ ...(await orig<typeof import('@/lib/store/kv')>()), getKV: () => h.kv.current }));
vi.mock('@/lib/auth/session', () => ({ getSessionWallet: async () => h.wallet.current }));
vi.mock('@/lib/solana/payment', async (orig) => ({
  ...(await orig<typeof import('@/lib/solana/payment')>()),
  // injected RPC: no network calls
  paymentRpc: () => ({
    getTransaction: () => ({
      send: async () => {
        if (h.rpcThrows.current) throw new Error('rpc secret detail');
        return h.tx.current;
      },
    }),
  }),
}));

import { POST as confirmPOST } from './pro/confirm/route';
import { POST as intentPOST } from './pro/intent/route';
import { GET as sessionGET } from './session/route';

const HOST = 'localhost:3000';
const USDC_DEVNET = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
const SIG = getBase58Decoder().decode(new Uint8Array(64).fill(9));
let WALLET: string, TREASURY: string, ATA_A: string, ATA_B: string;
beforeAll(async () => {
  [WALLET, TREASURY, ATA_A, ATA_B] = await Promise.all([0, 1, 2, 3].map(async () => (await generateKeyPairSigner()).address as string));
});

const req = (path: string, body?: unknown, headers: Record<string, string> = {}, method = 'POST') =>
  new Request(`http://${HOST}${path}`, {
    method,
    headers: { host: HOST, 'content-type': 'application/json', 'x-real-ip': '9.9.9.9', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  h.kv.current = new MemoryKV();
  h.wallet.current = WALLET;
  h.env.current = { APP_DOMAIN: undefined, SOLANA_PAYMENT_NETWORK: 'devnet', PRO_PRICE_USDC: 5, PRO_TREASURY_ADDRESS: TREASURY };
  h.tx.current = null;
  h.rpcThrows.current = false;
});

const bal = (accountIndex: number, owner: string, amount: string) => ({
  accountIndex,
  mint: USDC_DEVNET,
  owner,
  programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  uiTokenAmount: { amount, decimals: 6, uiAmount: Number(amount) / 1e6, uiAmountString: String(Number(amount) / 1e6) },
});
const paidTx = (ref: string) => ({
  blockTime: Math.floor(Date.now() / 1000) - 30,
  slot: 1,
  meta: {
    err: null,
    preTokenBalances: [bal(1, WALLET, '9000000')],
    postTokenBalances: [bal(1, WALLET, '4000000'), bal(2, TREASURY, '5000000')],
    loadedAddresses: { readonly: [], writable: [] },
  },
  transaction: {
    signatures: [SIG],
    message: {
      accountKeys: [WALLET, ATA_A, ATA_B, ref].map((pubkey, i) => ({ pubkey, signer: i === 0, writable: i < 3, source: 'transaction' })),
      instructions: [],
    },
  },
});

describe('POST /api/pro/intent', () => {
  it('401 without session', async () => {
    h.wallet.current = null;
    expect((await intentPOST(req('/api/pro/intent'))).status).toBe(401);
  });
  it('503 payments_unavailable when no treasury is configured', async () => {
    h.env.current = { ...h.env.current, PRO_TREASURY_ADDRESS: undefined };
    const res = await intentPOST(req('/api/pro/intent'));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'payments_unavailable' });
  });
  it('503 on mainnet without a payment RPC (fails closed, never uses SOLANA_RPC_URL)', async () => {
    h.env.current = { ...h.env.current, SOLANA_PAYMENT_NETWORK: 'mainnet-beta', SOLANA_RPC_URL: 'https://mainnet.example' };
    expect((await intentPOST(req('/api/pro/intent'))).status).toBe(503);
  });
  it('200 with reference, amount, amountRaw, mint, recipient, network; stores payref for the session wallet', async () => {
    const res = await intentPOST(req('/api/pro/intent'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body).toMatchObject({ amount: 5, amountRaw: '5000000', mint: USDC_DEVNET, recipient: TREASURY, network: 'devnet' });
    expect(await (h.kv.current as MemoryKV).get(`payref:${body.reference}`)).toBe(WALLET);
  });
  it('403 on a foreign Origin', async () => {
    expect((await intentPOST(req('/api/pro/intent', undefined, { origin: 'https://evil.example' }))).status).toBe(403);
  });
  it('429 after 10 per window, shared with confirm (bucket "pro"), before session work', async () => {
    for (let i = 0; i < 5; i++) expect((await intentPOST(req('/api/pro/intent'))).status).toBe(200);
    for (let i = 0; i < 5; i++) expect((await confirmPOST(req('/api/pro/confirm', { signature: SIG }))).status).not.toBe(429);
    h.wallet.current = null;
    expect((await intentPOST(req('/api/pro/intent'))).status).toBe(429);
  });
});

describe('POST /api/pro/confirm', () => {
  it('401 without session', async () => {
    h.wallet.current = null;
    expect((await confirmPOST(req('/api/pro/confirm', { signature: SIG }))).status).toBe(401);
  });
  it('400 on a bad signature, without echoing input', async () => {
    const short = getBase58Decoder().decode(new Uint8Array(32).fill(1));
    for (const body of [{ signature: 'not<script>' }, { signature: short }, {}, { signature: 42 }, undefined]) {
      const res = await confirmPOST(req('/api/pro/confirm', body));
      expect(res.status).toBe(400);
      expect(JSON.stringify(await res.json())).not.toContain('script');
    }
  });
  it('503 payments_unavailable when no treasury is configured', async () => {
    h.env.current = { ...h.env.current, PRO_TREASURY_ADDRESS: undefined };
    const res = await confirmPOST(req('/api/pro/confirm', { signature: SIG }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'payments_unavailable' });
  });
  it('404 not_found while the tx is not visible yet', async () => {
    const res = await confirmPOST(req('/api/pro/confirm', { signature: SIG }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });
  it('happy path with an injected RPC: 200 proUntil; replay → 409 replayed', async () => {
    const intent = await (await intentPOST(req('/api/pro/intent'))).json();
    h.tx.current = paidTx(intent.reference);
    const res = await confirmPOST(req('/api/pro/confirm', { signature: SIG }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(Date.parse(body.proUntil)).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    const again = await confirmPOST(req('/api/pro/confirm', { signature: SIG }));
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: 'replayed' });
  });
  it('a watchlist made on Free joins the daily check when Pro is granted', async () => {
    await (h.kv.current as MemoryKV).set(`watch:${WALLET}`, { mints: [{ mint: TREASURY, name: null, symbol: null, addedAt: 'x' }] });
    const intent = await (await intentPOST(req('/api/pro/intent'))).json();
    h.tx.current = paidTx(intent.reference);
    expect((await confirmPOST(req('/api/pro/confirm', { signature: SIG }))).status).toBe(200);
    expect(await (h.kv.current as MemoryKV).smembers('watch:pro')).toEqual([WALLET]);
  });
  it('422 with the verdict code when verification fails', async () => {
    await intentPOST(req('/api/pro/intent'));
    h.tx.current = paidTx('11111111111111111111111111111111'); // no payref for this key
    const res = await confirmPOST(req('/api/pro/confirm', { signature: SIG }));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'missing_reference' });
  });
  it('503 busy when the wallet lock cannot be taken (UI retries)', async () => {
    const intent = await (await intentPOST(req('/api/pro/intent'))).json();
    h.tx.current = paidTx(intent.reference);
    await (h.kv.current as MemoryKV).set(`prolock:${WALLET}`, 'held', { ttlSec: 10 });
    const res = await confirmPOST(req('/api/pro/confirm', { signature: SIG }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'busy' });
  });
  it('502 upstream on RPC failure, without details', async () => {
    h.rpcThrows.current = true;
    const res = await confirmPOST(req('/api/pro/confirm', { signature: SIG }));
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain('secret');
  });
});

describe('GET /api/session', () => {
  const get = (headers: Record<string, string> = {}) => req('/api/session', undefined, headers, 'GET');
  it('401 when signed out', async () => {
    h.wallet.current = null;
    expect((await sessionGET(get())).status).toBe(401);
  });
  it('free plan with its limit', async () => {
    const res = await sessionGET(get());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ wallet: WALLET, plan: 'free', limit: 3, unread: 0, watching: [] });
  });
  it('pro plan with proUntil and limit 10', async () => {
    const until = new Date(Date.now() + 5 * 86_400_000).toISOString();
    await (h.kv.current as MemoryKV).set(`pro:${WALLET}`, until);
    expect(await (await sessionGET(get())).json()).toEqual({ wallet: WALLET, plan: 'pro', proUntil: until, limit: 10, unread: 0, watching: [] });
  });
  it('a Pro wallet with a list is put back in the daily check', async () => {
    await (h.kv.current as MemoryKV).set(`pro:${WALLET}`, new Date(Date.now() + 86_400_000).toISOString());
    await (h.kv.current as MemoryKV).set(`watch:${WALLET}`, { mints: [{ mint: TREASURY, name: null, symbol: null, addedAt: 'x' }] });
    await sessionGET(get());
    expect(await (h.kv.current as MemoryKV).smembers('watch:pro')).toEqual([WALLET]);
  });
  it('rate limit 60 per window on its own bucket', async () => {
    for (let i = 0; i < 60; i++) expect((await sessionGET(get({ 'x-real-ip': '6.6.6.6' }))).status).toBe(200);
    expect((await sessionGET(get({ 'x-real-ip': '6.6.6.6' }))).status).toBe(429);
  });
  it('403 on a foreign Origin', async () => {
    expect((await sessionGET(get({ origin: 'https://evil.example' }))).status).toBe(403);
  });
});
