import { generateKeyPairSigner, getBase58Decoder } from '@solana/kit';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '@/lib/env';
import { UpstreamError } from '@/lib/http';
import { MemoryKV, type KV } from '@/lib/store/kv';
import { getPlan } from '@/lib/store/limits';
import {
  confirmPayment,
  createPaymentIntent,
  isSignatureString,
  paymentConfig,
  usdcToRaw,
  USDC_MINT,
  type PaymentConfig,
  type PaymentRpc,
} from './payment';

const T0 = Date.parse('2026-12-06T12:00:00Z');
const DAY = 86_400_000;
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const USDC = USDC_MINT.devnet;

// Addresses are generated, not hard-coded, so fixtures carry no high-entropy literals.
const fresh = async () => (await generateKeyPairSigner()).address as string;
let WALLET: string, OTHER: string, TREASURY: string, FAKE_MINT: string, WALLET_ATA: string, OTHER_ATA: string, TREASURY_ATA: string, STRANGER_ATA: string;
beforeAll(async () => {
  [WALLET, OTHER, TREASURY, FAKE_MINT, WALLET_ATA, OTHER_ATA, TREASURY_ATA, STRANGER_ATA] = await Promise.all(Array.from({ length: 8 }, fresh));
});

const sig = (n: number) => getBase58Decoder().decode(new Uint8Array(64).fill(n));

const config = (): PaymentConfig => ({
  network: 'devnet',
  mint: USDC,
  treasury: TREASURY,
  priceUsdc: 5,
  amountRaw: BigInt(5_000_000),
  rpcUrl: 'http://rpc.invalid',
});

const bal = (accountIndex: number, mint: string, owner: string, amount: bigint) => ({
  accountIndex,
  mint,
  owner,
  programId: TOKEN_PROGRAM,
  uiTokenAmount: { amount: amount.toString(), decimals: 6, uiAmount: Number(amount) / 1e6, uiAmountString: String(Number(amount) / 1e6) },
});

type TxOpts = {
  ref?: string | null;
  payer?: string;
  payerAta?: string;
  dest?: string;
  destOwner?: string;
  mint?: string;
  amount?: bigint;
  err?: unknown;
  blockTime?: number | bigint | null;
  destPre?: bigint | null; // null: the destination account is created in this tx (no pre entry)
  signature?: string; // signatures[0] (fee payer); defaults to sig(1)
};

/** A realistic getTransaction(jsonParsed, v0) result for create-ATA-idempotent + transferChecked with a reference key. */
function transferTx(o: TxOpts = {}) {
  const payer = o.payer ?? WALLET;
  const payerAta = o.payerAta ?? (payer === WALLET ? WALLET_ATA : OTHER_ATA);
  const dest = o.dest ?? TREASURY_ATA;
  const destOwner = o.destOwner ?? TREASURY;
  const mint = o.mint ?? USDC;
  const amount = o.amount ?? BigInt(5_000_000);
  const destPre = o.destPre === undefined ? null : o.destPre;
  const ref = o.ref === undefined ? null : o.ref;
  const keys = [
    { pubkey: payer, signer: true, source: 'transaction', writable: true },
    { pubkey: payerAta, signer: false, source: 'transaction', writable: true },
    { pubkey: dest, signer: false, source: 'transaction', writable: true },
    ...(ref ? [{ pubkey: ref, signer: false, source: 'transaction', writable: false }] : []),
    { pubkey: mint, signer: false, source: 'transaction', writable: false },
    { pubkey: TOKEN_PROGRAM, signer: false, source: 'transaction', writable: false },
  ];
  const pre = [bal(1, mint, payer, BigInt(20_000_000)), ...(destPre === null ? [] : [bal(2, mint, destOwner, destPre)])];
  const post = [bal(1, mint, payer, BigInt(20_000_000) - amount), bal(2, mint, destOwner, (destPre ?? BigInt(0)) + amount)];
  return {
    blockTime: o.blockTime === undefined ? Math.floor(T0 / 1000) - 60 : o.blockTime,
    slot: 330_000_000,
    version: 0,
    meta: {
      err: o.err === undefined ? null : o.err,
      fee: 5000,
      preBalances: [1_000_000_000, 2_039_280, 0],
      postBalances: [997_955_720, 2_039_280, 2_039_280],
      preTokenBalances: pre,
      postTokenBalances: post,
      loadedAddresses: { readonly: [], writable: [] },
      logMessages: [],
      status: o.err ? { Err: o.err } : { Ok: null },
    },
    transaction: {
      signatures: [o.signature ?? sig(1), sig(99)],
      message: {
        accountKeys: keys,
        recentBlockhash: '11111111111111111111111111111111',
        instructions: [
          {
            program: 'spl-token',
            programId: TOKEN_PROGRAM,
            parsed: { type: 'transferChecked', info: { source: payerAta, destination: dest, mint, authority: payer, tokenAmount: { amount: amount.toString(), decimals: 6 } } },
            stackHeight: null,
          },
        ],
      },
    },
  };
}

function fakeRpc(result: unknown | ((signature: string) => unknown)): PaymentRpc & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  return {
    calls,
    getTransaction(signature: string, cfg: unknown) {
      calls.push([signature, cfg]);
      return { send: async () => (typeof result === 'function' ? (result as (s: string) => unknown)(signature) : result) as never };
    },
  };
}

let kv: MemoryKV;
const now = () => T0;
beforeEach(() => {
  kv = new MemoryKV(now);
});

async function issueRef(wallet = WALLET): Promise<string> {
  return (await createPaymentIntent(kv, wallet, config())).reference;
}
const confirm = (rpc: PaymentRpc, signature = sig(1), wallet = WALLET, k: KV = kv, cfg: PaymentConfig = config()) =>
  confirmPayment(k, { wallet, signature, rpc, config: cfg, now });

describe('confirmPayment (brief)', () => {
  it('valid payment grants pro 30 days', async () => {
    const ref = await issueRef();
    const rpc = fakeRpc(transferTx({ ref }));
    const r = await confirm(rpc);
    expect(r).toEqual({ ok: true, proUntil: new Date(T0 + 30 * DAY).toISOString() });
    expect(await getPlan(kv, WALLET, now)).toEqual({ plan: 'pro', proUntil: new Date(T0 + 30 * DAY).toISOString() });
    expect(rpc.calls[0]).toEqual([sig(1), { commitment: 'confirmed', maxSupportedTransactionVersion: 0, encoding: 'jsonParsed' }]);
    expect(await kv.get(`payref:${ref}`)).toBeNull(); // consumed on success
    expect(await kv.get(`paysig:${sig(1)}`)).not.toBeNull();
  });

  it('same signature twice → replayed', async () => {
    const ref = await issueRef();
    const rpc = fakeRpc(transferTx({ ref }));
    expect((await confirm(rpc)).ok).toBe(true);
    expect(await confirm(rpc)).toEqual({ ok: false, error: 'replayed' });
    // Pro was not extended twice
    expect((await getPlan(kv, WALLET, now)).proUntil).toBe(new Date(T0 + 30 * DAY).toISOString());
  });

  it('fake mint → wrong_mint', async () => {
    const ref = await issueRef();
    expect(await confirm(fakeRpc(transferTx({ ref, mint: FAKE_MINT })))).toEqual({ ok: false, error: 'wrong_mint' });
  });

  it('4.99 USDC → underpaid', async () => {
    const ref = await issueRef();
    expect(await confirm(fakeRpc(transferTx({ ref, amount: BigInt(4_990_000) })))).toEqual({ ok: false, error: 'underpaid' });
  });

  it('payer is another wallet → wrong_payer', async () => {
    const ref = await issueRef(WALLET);
    expect(await confirm(fakeRpc(transferTx({ ref, payer: OTHER })))).toEqual({ ok: false, error: 'wrong_payer' });
  });

  it('no reference → missing_reference', async () => {
    await issueRef();
    expect(await confirm(fakeRpc(transferTx({ ref: null })))).toEqual({ ok: false, error: 'missing_reference' });
  });

  it('meta.err set → failed_tx', async () => {
    const ref = await issueRef();
    const r = await confirm(fakeRpc(transferTx({ ref, err: { InstructionError: [1, { Custom: 1 }] } })));
    expect(r).toEqual({ ok: false, error: 'failed_tx' });
  });
});

describe('confirmPayment (rulings)', () => {
  it('tx not visible yet → not_found', async () => {
    await issueRef();
    expect(await confirm(fakeRpc(null))).toEqual({ ok: false, error: 'not_found' });
  });

  it('a reference issued for another wallet → missing_reference', async () => {
    const ref = await issueRef(OTHER);
    expect(await confirm(fakeRpc(transferTx({ ref })))).toEqual({ ok: false, error: 'missing_reference' });
    expect(await kv.get(`payref:${ref}`)).toBe(OTHER); // untouched
  });

  it('treasury receiving a non-USDC mint → wrong_mint', async () => {
    const ref = await issueRef();
    expect(await confirm(fakeRpc(transferTx({ ref, mint: FAKE_MINT, destPre: BigInt(0) })))).toEqual({ ok: false, error: 'wrong_mint' });
  });

  it('USDC sent to a different owner → wrong_recipient', async () => {
    const ref = await issueRef();
    expect(await confirm(fakeRpc(transferTx({ ref, dest: STRANGER_ATA, destOwner: OTHER })))).toEqual({ ok: false, error: 'wrong_recipient' });
  });

  it('blockTime older than 1 h → missing_reference', async () => {
    const ref = await issueRef();
    const old = Math.floor(T0 / 1000) - 3601;
    expect(await confirm(fakeRpc(transferTx({ ref, blockTime: old })))).toEqual({ ok: false, error: 'missing_reference' });
  });

  it('missing blockTime fails closed → missing_reference', async () => {
    const ref = await issueRef();
    expect(await confirm(fakeRpc(transferTx({ ref, blockTime: null })))).toEqual({ ok: false, error: 'missing_reference' });
  });

  it('accepts bigint blockTime (kit RPC returns bigints)', async () => {
    const ref = await issueRef();
    expect((await confirm(fakeRpc(transferTx({ ref, blockTime: BigInt(Math.floor(T0 / 1000) - 5) })))).ok).toBe(true);
  });

  it('treasury account with an existing balance: only the increase counts', async () => {
    const ref = await issueRef();
    expect((await confirm(fakeRpc(transferTx({ ref, destPre: BigInt(123_000_000) })))).ok).toBe(true);
  });

  it('a 4.99 transfer into a treasury holding 1000 USDC is still underpaid', async () => {
    const ref = await issueRef();
    expect(await confirm(fakeRpc(transferTx({ ref, destPre: BigInt(1_000_000_000), amount: BigInt(4_999_999) })))).toEqual({ ok: false, error: 'underpaid' });
  });

  it('compares raw amounts as BigInt beyond 2^53', async () => {
    const ref = await issueRef();
    const big = BigInt(2) ** BigInt(60);
    const tx = transferTx({ ref, destPre: big });
    // treasury goes from 2^60 to 2^60 + 4_999_999: a float diff would round this to 0 or 8
    tx.meta.postTokenBalances[1] = bal(2, USDC, TREASURY, big + BigInt(4_999_999));
    expect(await confirm(fakeRpc(tx))).toEqual({ ok: false, error: 'underpaid' });
  });

  it('reference in v0 loaded addresses is found', async () => {
    const ref = await issueRef();
    const tx = transferTx({ ref: null });
    tx.meta.loadedAddresses.readonly = [ref] as never[];
    expect((await confirm(fakeRpc(tx))).ok).toBe(true);
  });

  it('a failed check does not consume the payref; a later valid tx with it succeeds', async () => {
    const ref = await issueRef();
    expect((await confirm(fakeRpc(transferTx({ ref, amount: BigInt(1), signature: sig(2) })), sig(2))).ok).toBe(false);
    expect((await confirm(fakeRpc(transferTx({ ref, signature: sig(3) })), sig(3))).ok).toBe(true);
  });

  it('the payref is single-use: a second tx with the same reference → missing_reference', async () => {
    const ref = await issueRef();
    expect((await confirm(fakeRpc(transferTx({ ref, signature: sig(4) })), sig(4))).ok).toBe(true);
    expect(await confirm(fakeRpc(transferTx({ ref, signature: sig(5) })), sig(5))).toEqual({ ok: false, error: 'missing_reference' });
  });

  it('an expired payref (30 min TTL) → missing_reference', async () => {
    let t = T0;
    const k = new MemoryKV(() => t);
    const ref = (await createPaymentIntent(k, WALLET, config())).reference;
    t = T0 + 1801_000;
    const r = await confirmPayment(k, { wallet: WALLET, signature: sig(1), rpc: fakeRpc(transferTx({ ref, blockTime: Math.floor(t / 1000) - 10 })), config: config(), now: () => t });
    expect(r).toEqual({ ok: false, error: 'missing_reference' });
  });

  it('a replayed signature is rejected before calling the RPC', async () => {
    await kv.set(`paysig:${sig(1)}`, WALLET);
    const rpc = fakeRpc(transferTx({ ref: await issueRef() }));
    expect(await confirm(rpc)).toEqual({ ok: false, error: 'replayed' });
    expect(rpc.calls).toHaveLength(0);
  });

  it('paysig is written with nx and a TTL of at least 400 days', async () => {
    const setSpy = vi.spyOn(kv, 'set');
    const ref = await issueRef();
    await confirm(fakeRpc(transferTx({ ref })));
    const call = setSpy.mock.calls.find(([k]) => k === `paysig:${sig(1)}`);
    expect(call?.[2]?.nx).toBe(true);
    expect(call?.[2]?.ttlSec ?? Infinity).toBeGreaterThanOrEqual(400 * 86_400);
  });

  it('grantPro throws → the error propagates and the claim stays pending; the same wallet resumes it with the same signature', async () => {
    const ref = await issueRef();
    const broken: KV = Object.create(kv);
    broken.set = async (k, v, o) => {
      if (k.startsWith('pro:')) throw new Error('kv down');
      return kv.set(k, v, o);
    };
    await expect(confirm(fakeRpc(transferTx({ ref })), sig(1), WALLET, broken)).rejects.toThrow('kv down');
    expect(await kv.get(`paysig:${sig(1)}`)).toEqual({ wallet: WALLET, state: 'pending' });
    expect(await getPlan(kv, WALLET, now)).toEqual({ plan: 'free' });
    // another wallet cannot take over the pending claim
    expect(await confirm(fakeRpc(transferTx({ ref, payer: OTHER })), sig(1), OTHER)).toEqual({ ok: false, error: 'replayed' });
    // the reference was consumed before the failure; the resume does not need it
    expect(await kv.get(`payref:${ref}`)).toBeNull();
    expect(await confirm(fakeRpc(transferTx({ ref })))).toEqual({ ok: true, proUntil: new Date(T0 + 30 * DAY).toISOString() });
    expect(await kv.get(`paysig:${sig(1)}`)).toEqual({ wallet: WALLET, state: 'granted' });
    expect(await confirm(fakeRpc(transferTx({ ref })))).toEqual({ ok: false, error: 'replayed' });
    expect((await getPlan(kv, WALLET, now)).proUntil).toBe(new Date(T0 + 30 * DAY).toISOString());
  });

  it('the store failing while taking the wallet lock → error propagates, claim pending, a later retry grants once', async () => {
    const ref = await issueRef();
    const broken: KV = Object.create(kv);
    broken.set = async (k, v, o) => {
      if (k.startsWith('prolock:')) throw new Error('kv down');
      return kv.set(k, v, o);
    };
    await expect(confirm(fakeRpc(transferTx({ ref })), sig(1), WALLET, broken)).rejects.toThrow('kv down');
    expect(await kv.get(`paysig:${sig(1)}`)).toEqual({ wallet: WALLET, state: 'pending' });
    expect(await kv.get(`payref:${ref}`)).toBe(WALLET);
    expect((await confirm(fakeRpc(transferTx({ ref })))).ok).toBe(true);
    expect(await kv.get(`payref:${ref}`)).toBeNull();
    expect((await getPlan(kv, WALLET, now)).proUntil).toBe(new Date(T0 + 30 * DAY).toISOString());
  });

  it('marking the claim granted fails after Pro was extended → a retry does not extend Pro again', async () => {
    const ref = await issueRef();
    const broken: KV = Object.create(kv);
    broken.set = async (k, v, o) => {
      if (k.startsWith('paysig:') && (v as { state?: string })?.state === 'granted') throw new Error('kv down');
      return kv.set(k, v, o);
    };
    await expect(confirm(fakeRpc(transferTx({ ref })), sig(1), WALLET, broken)).rejects.toThrow('kv down');
    expect(await kv.get(`paysig:${sig(1)}`)).toEqual({ wallet: WALLET, state: 'pending' });
    const until = new Date(T0 + 30 * DAY).toISOString();
    expect((await getPlan(kv, WALLET, now)).proUntil).toBe(until);
    expect(await confirm(fakeRpc(transferTx({ ref })))).toEqual({ ok: true, proUntil: until });
    expect((await getPlan(kv, WALLET, now)).proUntil).toBe(until);
    expect(await kv.get(`paysig:${sig(1)}`)).toEqual({ wallet: WALLET, state: 'granted' });
  });

  it('a pending claim is resumed after the 1 h age limit (it was checked when claimed)', async () => {
    const ref = await issueRef();
    await kv.set(`paysig:${sig(1)}`, { wallet: WALLET, state: 'pending' });
    await kv.del(`payref:${ref}`);
    const late = () => T0 + 5 * 3_600_000;
    const r = await confirmPayment(kv, { wallet: WALLET, signature: sig(1), rpc: fakeRpc(transferTx({ ref })), config: config(), now: late });
    expect(r).toEqual({ ok: true, proUntil: new Date(late() + 30 * DAY).toISOString() });
  });

  it('a resumed claim still re-checks the transaction on-chain', async () => {
    const ref = await issueRef();
    await kv.set(`paysig:${sig(1)}`, { wallet: WALLET, state: 'pending' });
    expect(await confirm(fakeRpc(transferTx({ ref, amount: BigInt(4_990_000) })))).toEqual({ ok: false, error: 'underpaid' });
    expect(await getPlan(kv, WALLET, now)).toEqual({ plan: 'free' });
  });

  it('an RPC failure throws UpstreamError (not reported as a verdict) and claims nothing', async () => {
    await issueRef();
    const rpc: PaymentRpc = { getTransaction: () => ({ send: async () => Promise.reject(new Error('503')) }) };
    await expect(confirm(rpc)).rejects.toBeInstanceOf(UpstreamError);
    expect(await kv.get(`paysig:${sig(1)}`)).toBeNull();
  });
});

describe('confirmPayment (review fixes)', () => {
  it('a tx looked up by a secondary signature → not_found and grants nothing', async () => {
    const ref = await issueRef();
    // the RPC resolves the tx for its second signer; signatures[0] is sig(1)
    const r = await confirm(fakeRpc(transferTx({ ref })), sig(99));
    expect(r).toEqual({ ok: false, error: 'not_found' });
    expect(await getPlan(kv, WALLET, now)).toEqual({ plan: 'free' });
    expect(await kv.get(`paysig:${sig(99)}`)).toBeNull();
    expect(await kv.get(`payref:${ref}`)).toBe(WALLET);
  });

  it('two distinct txs with the same reference confirmed concurrently → exactly one grants', async () => {
    const ref = await issueRef();
    const [a, b] = await Promise.all([
      confirm(fakeRpc(transferTx({ ref, signature: sig(2) })), sig(2)),
      confirm(fakeRpc(transferTx({ ref, signature: sig(3) })), sig(3)),
    ]);
    expect([a, b].filter((r) => r.ok)).toHaveLength(1);
    expect([a, b].find((r) => !r.ok)).toEqual({ ok: false, error: 'missing_reference' });
    expect((await getPlan(kv, WALLET, now)).proUntil).toBe(new Date(T0 + 30 * DAY).toISOString());
    // the loser released its signature claim
    const loser = a.ok ? sig(3) : sig(2);
    expect(await kv.get(`paysig:${loser}`)).toBeNull();
  });

  it('two concurrent confirms for the same wallet with different valid txs → proUntil = now + 60 days', async () => {
    const [r1, r2] = [await issueRef(), await issueRef()];
    const [a, b] = await Promise.all([
      confirm(fakeRpc(transferTx({ ref: r1, signature: sig(2) })), sig(2)),
      confirm(fakeRpc(transferTx({ ref: r2, signature: sig(3) })), sig(3)),
    ]);
    expect(a.ok && b.ok).toBe(true);
    expect((await getPlan(kv, WALLET, now)).proUntil).toBe(new Date(T0 + 60 * DAY).toISOString());
  });

  it('two concurrent confirms with the same signature → one ok, the other replayed', async () => {
    const ref = await issueRef();
    const rpc = fakeRpc(transferTx({ ref }));
    const results = await Promise.all([confirm(rpc), confirm(rpc)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, error: 'replayed' });
    expect((await getPlan(kv, WALLET, now)).proUntil).toBe(new Date(T0 + 30 * DAY).toISOString());
  });

  it('wallet lock held elsewhere → busy; paysig and payref released so a retry works', async () => {
    const ref = await issueRef();
    await kv.set(`prolock:${WALLET}`, 'someone-else', { ttlSec: 10 });
    expect(await confirm(fakeRpc(transferTx({ ref })))).toEqual({ ok: false, error: 'busy' });
    expect(await kv.get(`paysig:${sig(1)}`)).toBeNull();
    expect(await kv.get(`payref:${ref}`)).toBe(WALLET);
    await kv.del(`prolock:${WALLET}`);
    expect((await confirm(fakeRpc(transferTx({ ref })))).ok).toBe(true);
    expect(await kv.get(`prolock:${WALLET}`)).toBeNull(); // released after success
  });

  it('treasury == wallet (paying yourself) → underpaid', async () => {
    const ref = await issueRef();
    const self = { ...config(), treasury: WALLET };
    const r = await confirm(fakeRpc(transferTx({ ref, destOwner: WALLET, destPre: BigInt(0) })), sig(1), WALLET, kv, self);
    expect(r).toEqual({ ok: false, error: 'underpaid' });
  });

  it('owner change (SetAuthority) of a funded token account to the treasury gives no credit', async () => {
    const ref = await issueRef();
    const tx = transferTx({ ref });
    // no transfer: the wallet's 5 USDC account is handed to the treasury with SetAuthority(AccountOwner)
    tx.meta.preTokenBalances = [bal(1, USDC, WALLET, BigInt(5_000_000))];
    tx.meta.postTokenBalances = [bal(1, USDC, TREASURY, BigInt(5_000_000))];
    tx.transaction.message.instructions = [
      {
        program: 'spl-token',
        programId: TOKEN_PROGRAM,
        parsed: { type: 'setAuthority', info: { account: WALLET_ATA, authority: WALLET, authorityType: 'accountOwner', newAuthority: TREASURY } },
        stackHeight: null,
      } as never,
    ];
    expect(await confirm(fakeRpc(tx))).toEqual({ ok: false, error: 'wrong_recipient' });
    expect(await getPlan(kv, WALLET, now)).toEqual({ plan: 'free' });
  });

  it('owner change plus a transfer into that account still gives no credit', async () => {
    const ref = await issueRef();
    const tx = transferTx({ ref });
    tx.meta.preTokenBalances = [bal(1, USDC, WALLET, BigInt(20_000_000)), bal(2, USDC, WALLET, BigInt(0))];
    tx.meta.postTokenBalances = [bal(1, USDC, WALLET, BigInt(15_000_000)), bal(2, USDC, TREASURY, BigInt(5_000_000))];
    expect((await confirm(fakeRpc(tx))).ok).toBe(false);
  });
});

describe('createPaymentIntent', () => {
  it('returns a fresh reference, amount, raw amount, mint, treasury owner and network; stores payref for 30 min', async () => {
    let t = T0;
    const k = new MemoryKV(() => t);
    const a = await createPaymentIntent(k, WALLET, config());
    const b = await createPaymentIntent(k, WALLET, config());
    expect(a.reference).not.toBe(b.reference);
    expect(a).toEqual({ reference: a.reference, amount: 5, amountRaw: '5000000', mint: USDC, recipient: TREASURY, network: 'devnet' });
    expect(await k.get(`payref:${a.reference}`)).toBe(WALLET);
    t = T0 + 1799_000;
    expect(await k.get(`payref:${a.reference}`)).toBe(WALLET);
    t = T0 + 1800_000;
    expect(await k.get(`payref:${a.reference}`)).toBeNull();
  });
});

describe('paymentConfig', () => {
  const env = (over: Partial<Env>): Env =>
    ({ SOLANA_PAYMENT_NETWORK: 'devnet', PRO_PRICE_USDC: 5, PRO_TREASURY_ADDRESS: TREASURY, ...over }) as Env;

  it('null when the treasury is unset or not an address', () => {
    expect(paymentConfig(env({ PRO_TREASURY_ADDRESS: undefined }))).toBeNull();
    expect(paymentConfig(env({ PRO_TREASURY_ADDRESS: 'not-an-address' }))).toBeNull();
  });
  it('devnet defaults to the public devnet RPC and never uses the mainnet data RPC', () => {
    const c = paymentConfig(env({ SOLANA_RPC_URL: 'https://mainnet.example' }));
    expect(c).toMatchObject({ network: 'devnet', mint: USDC_MINT.devnet, rpcUrl: 'https://api.devnet.solana.com', amountRaw: BigInt(5_000_000) });
  });
  it('maps mainnet-beta to mainnet with the mainnet mint; fails closed without SOLANA_PAYMENT_RPC_URL', () => {
    expect(paymentConfig(env({ SOLANA_PAYMENT_NETWORK: 'mainnet-beta', SOLANA_RPC_URL: 'https://mainnet.example' }))).toBeNull();
    const c = paymentConfig(env({ SOLANA_PAYMENT_NETWORK: 'mainnet-beta', SOLANA_PAYMENT_RPC_URL: 'https://pay.example' }));
    expect(c).toMatchObject({ network: 'mainnet', mint: USDC_MINT.mainnet, rpcUrl: 'https://pay.example' });
  });
  it('null when the price cannot be expressed in USDC base units', () => {
    expect(paymentConfig(env({ PRO_PRICE_USDC: 0.0000001 }))).toBeNull();
  });
});

describe('helpers', () => {
  it('usdcToRaw is exact', () => {
    expect(usdcToRaw(5)).toBe(BigInt(5_000_000));
    expect(usdcToRaw(4.99)).toBe(BigInt(4_990_000));
    expect(usdcToRaw(0.000001)).toBe(BigInt(1));
    expect(usdcToRaw(1234.5)).toBe(BigInt(1_234_500_000));
    expect(() => usdcToRaw(0.1 + 0.2)).toThrow();
    expect(() => usdcToRaw(1e-7)).toThrow();
    expect(() => usdcToRaw(0)).toThrow();
  });
  it('isSignatureString accepts only base58 that decodes to 64 bytes', () => {
    expect(isSignatureString(sig(7))).toBe(true);
    expect(isSignatureString(getBase58Decoder().decode(new Uint8Array(32).fill(7)))).toBe(false);
    expect(isSignatureString('0OIl')).toBe(false);
    expect(isSignatureString('')).toBe(false);
    expect(isSignatureString('1'.repeat(200))).toBe(false);
  });
});
