import 'server-only';
import { getBase58Encoder, getPublicKeyFromAddress, isAddress, verifySignature, type SignatureBytes } from '@solana/kit';
import type { KV } from '@/lib/store/kv';
import { parseSignInMessage } from './message';

export { buildSignInMessage, parseSignInMessage, type SignInFields } from './message';

const NONCE_TTL_SEC = 300;
const MAX_AGE_MS = 300_000;
const MAX_SKEW_MS = 60_000;

const nonceKey = (n: string) => `nonce:${n}`;

/** 16 random bytes as lowercase hex, stored single-use for 5 minutes. */
export async function createNonce(kv: KV): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const nonce = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  await kv.set(nonceKey(nonce), 1, { ttlSec: NONCE_TTL_SEC });
  return nonce;
}

export type VerifySignInInput = {
  message: string;
  /** base58-encoded 64-byte Ed25519 signature */
  signature: string;
  address: string;
  /** host[:port] the message must name (APP_DOMAIN or request Host) */
  expectedDomain: string;
  now?: number;
};

/**
 * Pure checks first (template, address, domain, time, signature); the nonce is consumed
 * last so a request without the private key cannot burn someone else's nonce.
 * Never throws on bad input.
 */
export async function verifySignIn(kv: KV, input: VerifySignInInput): Promise<boolean> {
  try {
    const { message, signature, address, expectedDomain } = input;
    const now = input.now ?? Date.now();

    const f = parseSignInMessage(message);
    if (!f) return false;
    if (typeof address !== 'string' || !isAddress(address) || f.address !== address) return false;
    if (f.domain !== expectedDomain) return false;

    const issued = Date.parse(f.issuedAt);
    if (now - issued > MAX_AGE_MS || issued - now > MAX_SKEW_MS) return false;

    if (typeof signature !== 'string' || signature.length === 0 || signature.length > 128) return false;
    const sig = getBase58Encoder().encode(signature);
    if (sig.length !== 64) return false;

    const key = await getPublicKeyFromAddress(address);
    const ok = await verifySignature(key, sig as SignatureBytes, new TextEncoder().encode(message));
    if (!ok) return false;

    return (await kv.take(nonceKey(f.nonce))) !== null;
  } catch {
    return false;
  }
}
