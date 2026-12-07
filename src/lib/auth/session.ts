import 'server-only';
import { cookies } from 'next/headers';
import { isAddress } from '@solana/kit';
import { jwtVerify, SignJWT } from 'jose';
import { getEnv } from '@/lib/env';

export const SESSION_COOKIE = 'tra_session';
export const SESSION_TTL_SEC = 7 * 86_400;
const MIN_SECRET_LEN = 32;

const keyOf = (secret: string) => {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LEN) {
    throw new Error(`SESSION_SECRET must be set (at least ${MIN_SECRET_LEN} characters)`);
  }
  return new TextEncoder().encode(secret);
};

/** HS256 JWT: sub = wallet, iat, exp = iat + 7 days. */
export async function signSessionToken(wallet: string, secret: string, now: number = Date.now()): Promise<string> {
  const key = keyOf(secret);
  const iat = Math.floor(now / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(wallet)
    .setIssuedAt(iat)
    .setExpirationTime(iat + SESSION_TTL_SEC)
    .sign(key);
}

/** Returns the wallet, or null for any invalid / expired / tampered token. */
export async function verifySessionToken(token: string, secret: string): Promise<string | null> {
  const key = keyOf(secret);
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] });
    return typeof payload.sub === 'string' && isAddress(payload.sub) ? payload.sub : null;
  } catch {
    return null;
  }
}

function requireSecret(): string {
  const s = getEnv().SESSION_SECRET;
  if (!s) throw new Error(`SESSION_SECRET must be set (at least ${MIN_SECRET_LEN} characters)`);
  return s;
}

const cookieOpts = (maxAge: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge,
});

/** Sign a session for `wallet` and set the cookie. Route Handler / Server Function only. */
export async function createSession(wallet: string): Promise<string> {
  const token = await signSessionToken(wallet, requireSecret());
  (await cookies()).set(SESSION_COOKIE, token, cookieOpts(SESSION_TTL_SEC));
  return token;
}

/** Wallet of the current session, or null. Throws only when SESSION_SECRET is missing. */
export async function getSessionWallet(): Promise<string | null> {
  const secret = requireSecret();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifySessionToken(token, secret);
}

export async function clearSession(): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, '', cookieOpts(0));
}
