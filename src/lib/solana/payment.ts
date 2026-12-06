import 'server-only';
import { createSolanaRpc, generateKeyPairSigner, getBase58Encoder, isAddress } from '@solana/kit';
import { getEnv, type Env } from '@/lib/env';
import { UpstreamError } from '@/lib/http';
import type { KV } from '@/lib/store/kv';
import { grantPro } from '@/lib/store/limits';

/*
 * Pro pass paid in USDC, verified on-chain. The browser builds and sends the transfer; the server trusts nothing
 * from it but the signature, and reads the transaction from a payment RPC for the configured network.
 */

// Circle USDC. Both are classic SPL Token (Tokenkeg) mints with 6 decimals.
export const USDC_MINT = {
  devnet: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
  mainnet: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
} as const;
export const USDC_DECIMALS = 6;

export const DEVNET_PUBLIC_RPC = 'https://api.devnet.solana.com';
export const PRO_DAYS = 30;
export const PAYREF_TTL_SEC = 1800;
// Signatures stay claimed far longer than any tx can be confirmed (the blockTime check below rejects > 1 h old).
export const PAYSIG_TTL_SEC = 400 * 86_400;
export const MAX_TX_AGE_MS = 3_600_000;

export type PaymentNetwork = 'devnet' | 'mainnet';
export type PaymentError =
  | 'not_found'
  | 'failed_tx'
  | 'wrong_mint'
  | 'wrong_recipient'
  | 'underpaid'
  | 'wrong_payer'
  | 'missing_reference'
  | 'replayed';
export type ConfirmResult = { ok: true; proUntil: string } | { ok: false; error: PaymentError };

export type PaymentConfig = {
  network: PaymentNetwork;
  mint: string;
  /** Treasury wallet (owner); the client derives its ATA. */
  treasury: string;
  priceUsdc: number;
  amountRaw: bigint;
  rpcUrl: string;
};

export type PaymentIntent = {
  reference: string;
  amount: number;
  amountRaw: string;
  mint: string;
  recipient: string;
  network: PaymentNetwork;
};

/** The single place where the env name ('mainnet-beta') maps to the API/UI name ('mainnet'). */
export function toPaymentNetwork(v: Env['SOLANA_PAYMENT_NETWORK']): PaymentNetwork {
  return v === 'mainnet-beta' ? 'mainnet' : 'devnet';
}

/** Exact USDC -> base units via the decimal string, never float multiplication. Throws if not representable. */
export function usdcToRaw(amount: number): bigint {
  const s = String(amount);
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m || (m[2]?.length ?? 0) > USDC_DECIMALS) throw new Error('price is not representable in USDC base units');
  const raw = BigInt(m[1]) * BigInt(10) ** BigInt(USDC_DECIMALS) + BigInt((m[2] ?? '').padEnd(USDC_DECIMALS, '0') || '0');
  if (raw <= BigInt(0)) throw new Error('price must be positive');
  return raw;
}

let warned = false;
const warnOnce = (msg: string) => {
  if (!warned) {
    warned = true;
    console.error(msg);
  }
};

/**
 * Payment settings, or null when payments are not available on this deployment (no or invalid treasury, a price
 * that is not exact in base units, or mainnet without a dedicated payment RPC). Never falls back to the mainnet
 * data RPC (SOLANA_RPC_URL).
 */
export function paymentConfig(env: Env = getEnv()): PaymentConfig | null {
  const treasury = env.PRO_TREASURY_ADDRESS;
  if (!treasury) return null;
  if (!isAddress(treasury)) {
    warnOnce('PRO_TREASURY_ADDRESS is not a valid address: payments are disabled');
    return null;
  }
  const network = toPaymentNetwork(env.SOLANA_PAYMENT_NETWORK);
  const rpcUrl = env.SOLANA_PAYMENT_RPC_URL ?? (network === 'devnet' ? DEVNET_PUBLIC_RPC : null);
  if (!rpcUrl) {
    warnOnce('SOLANA_PAYMENT_RPC_URL is required for mainnet payments: payments are disabled');
    return null;
  }
  let amountRaw: bigint;
  try {
    amountRaw = usdcToRaw(env.PRO_PRICE_USDC);
  } catch {
    warnOnce('PRO_PRICE_USDC is not an exact USDC amount: payments are disabled');
    return null;
  }
  return { network, mint: USDC_MINT[network], treasury, priceUsdc: env.PRO_PRICE_USDC, amountRaw, rpcUrl };
}

export class PaymentsUnavailableError extends Error {
  constructor() {
    super('payments_unavailable');
    this.name = 'PaymentsUnavailableError';
  }
}

function requireConfig(): PaymentConfig {
  const c = paymentConfig();
  if (!c) throw new PaymentsUnavailableError();
  return c;
}

/** True for a base58 string that decodes to exactly 64 bytes (an ed25519 tx signature). */
export function isSignatureString(s: string): boolean {
  if (typeof s !== 'string' || s.length < 64 || s.length > 88) return false;
  try {
    return getBase58Encoder().encode(s).length === 64;
  } catch {
    return false;
  }
}

export async function createPaymentIntent(kv: KV, wallet: string, config: PaymentConfig = requireConfig()): Promise<PaymentIntent> {
  // Only the public key is kept; the private key is never exported and is dropped with the signer.
  const reference = (await generateKeyPairSigner()).address as string;
  await kv.set(`payref:${reference}`, wallet, { ttlSec: PAYREF_TTL_SEC });
  return {
    reference,
    amount: config.priceUsdc,
    amountRaw: config.amountRaw.toString(),
    mint: config.mint,
    recipient: config.treasury,
    network: config.network,
  };
}

// The subset of the @solana/kit RPC used here. Tests inject a fake; production uses createSolanaRpc.
export interface PaymentRpc {
  getTransaction(
    signature: string,
    config: { commitment: 'confirmed'; maxSupportedTransactionVersion: 0; encoding: 'jsonParsed' },
  ): { send(): Promise<unknown> };
}

export function paymentRpc(config: PaymentConfig): PaymentRpc {
  return createSolanaRpc(config.rpcUrl) as unknown as PaymentRpc;
}

const rec = (v: unknown): Record<string, unknown> | undefined =>
  v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const toNum = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'bigint' ? Number(v) : null;

type Balance = { mint: string; owner: string; amount: bigint };

/** jsonParsed pre/postTokenBalances -> accountIndex -> balance. Entries without owner or a raw amount are skipped. */
function balances(list: unknown): Map<number, Balance> {
  const out = new Map<number, Balance>();
  for (const item of arr(list)) {
    const b = rec(item);
    const idx = toNum(b?.accountIndex);
    const amount = rec(b?.uiTokenAmount)?.amount;
    if (idx === null || typeof b?.mint !== 'string' || typeof b.owner !== 'string') continue;
    if (typeof amount !== 'string' || !/^\d+$/.test(amount)) continue;
    out.set(idx, { mint: b.mint, owner: b.owner, amount: BigInt(amount) });
  }
  return out;
}

/** Per token account: post − pre, a missing pre counting as 0 and a missing post (closed account) as 0. */
function tokenDeltas(meta: Record<string, unknown>): Array<{ mint: string; owner: string; delta: bigint }> {
  const pre = balances(meta.preTokenBalances);
  const post = balances(meta.postTokenBalances);
  const out: Array<{ mint: string; owner: string; delta: bigint }> = [];
  for (const idx of new Set([...pre.keys(), ...post.keys()])) {
    const a = pre.get(idx);
    const b = post.get(idx);
    const id = (b ?? a)!;
    out.push({ mint: id.mint, owner: id.owner, delta: (b?.amount ?? BigInt(0)) - (a?.amount ?? BigInt(0)) });
  }
  return out;
}

/** Static account keys (jsonParsed objects or plain strings) plus v0 lookup-table addresses. */
function accountKeys(tx: Record<string, unknown>, meta: Record<string, unknown>): string[] {
  const keys = arr(rec(rec(tx.transaction)?.message)?.accountKeys).map((k) => (typeof k === 'string' ? k : rec(k)?.pubkey));
  const loaded = rec(meta.loadedAddresses);
  const all = [...keys, ...arr(loaded?.writable), ...arr(loaded?.readonly)];
  return [...new Set(all.filter((k): k is string => typeof k === 'string'))];
}

const MAX_KEYS_CHECKED = 64;

/**
 * Verify a USDC payment and grant Pro. Checks run in this order: tx found and succeeded; a reference issued for
 * this wallet is among the account keys (and the tx is recent); the treasury received ≥ price in USDC; this wallet
 * paid it; the signature has not been used. Only then is Pro granted and the reference consumed.
 * RPC failures throw (callers report them as upstream errors, not as a verdict).
 */
export async function confirmPayment(
  kv: KV,
  opts: { wallet: string; signature: string; rpc?: PaymentRpc; config?: PaymentConfig; now?: () => number },
): Promise<ConfirmResult> {
  const config = opts.config ?? requireConfig();
  const now = opts.now ?? Date.now;
  const { wallet, signature } = opts;
  const fail = (error: PaymentError): ConfirmResult => ({ ok: false, error });
  const sigKey = `paysig:${signature}`;

  // Cheap early exit; the authoritative claim is the nx write below.
  if ((await kv.get(sigKey)) !== null) return fail('replayed');

  const rpc = opts.rpc ?? paymentRpc(config);
  let raw: unknown;
  try {
    raw = await rpc.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0, encoding: 'jsonParsed' }).send();
  } catch (err) {
    throw new UpstreamError('upstream', `Payment RPC error: ${err instanceof Error ? err.message : 'unknown'}`);
  }
  const tx = rec(raw);
  if (!tx) return fail('not_found');

  // 1. the transaction succeeded
  const meta = rec(tx.meta);
  if (!meta || meta.err !== null) return fail('failed_tx');

  // 2. a reference issued for this session wallet, on a recent tx
  const blockTime = toNum(tx.blockTime);
  if (blockTime === null || now() - blockTime * 1000 > MAX_TX_AGE_MS) return fail('missing_reference');
  let refKey: string | null = null;
  for (const key of accountKeys(tx, meta).slice(0, MAX_KEYS_CHECKED)) {
    if ((await kv.get<string>(`payref:${key}`)) === wallet) {
      refKey = `payref:${key}`;
      break;
    }
  }
  if (!refKey) return fail('missing_reference');

  // 3. the treasury received at least the price in USDC
  const deltas = tokenDeltas(meta);
  const toTreasury = deltas.filter((d) => d.owner === config.treasury);
  const paid = toTreasury.filter((d) => d.mint === config.mint);
  if (paid.length === 0) {
    return fail(toTreasury.some((d) => d.delta > BigInt(0)) ? 'wrong_mint' : 'wrong_recipient');
  }
  if (paid.reduce((s, d) => s + d.delta, BigInt(0)) < config.amountRaw) return fail('underpaid');

  // 4. the session wallet paid it
  if (!deltas.some((d) => d.owner === wallet && d.mint === config.mint && -d.delta >= config.amountRaw)) {
    return fail('wrong_payer');
  }

  // 5. claim the signature (atomic), then 6. grant
  if (!(await kv.set(sigKey, wallet, { nx: true, ttlSec: PAYSIG_TTL_SEC }))) return fail('replayed');
  let proUntil: string;
  try {
    proUntil = await grantPro(kv, wallet, PRO_DAYS, now);
  } catch (err) {
    await kv.del(sigKey);
    throw err;
  }
  await kv.del(refKey);
  return { ok: true, proUntil };
}
