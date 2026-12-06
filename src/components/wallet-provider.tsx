'use client';

import { createClient, getBase58Decoder } from '@solana/kit';
import { walletWithoutSigner } from '@solana/kit-plugin-wallet';
import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { fetchNonce, fetchSession, logout, verifySignIn, type Failure, type SessionInfo } from '@/lib/api-client';
import { buildSignInMessage } from '@/lib/auth/message';

/*
 * Wallet-standard connection (@solana/kit-plugin-wallet) plus our Sign-In With Solana session.
 * The session itself is an httpOnly cookie. GET /api/session is the source of truth (wallet, plan, limit);
 * a localStorage hint of the signed-in wallet is used only until that answer arrives (first paint).
 * A 401 from any API clears both.
 */

let client: ReturnType<typeof makeClient> | undefined;
function makeClient() {
  // SSR-safe: on the server the plugin stays 'pending' and never touches storage.
  return createClient().use(walletWithoutSigner({ chain: 'solana:mainnet' }));
}
const getClient = () => (client ??= makeClient());
export type WalletClient = ReturnType<typeof makeClient>;

const KEY = 'tra:signed-in';
const listeners = new Set<() => void>();
function subscribe(l: () => void) {
  listeners.add(l);
  window.addEventListener('storage', l);
  return () => {
    listeners.delete(l);
    window.removeEventListener('storage', l);
  };
}
const notify = () => listeners.forEach((l) => l());
const readHint = () => window.localStorage.getItem(KEY);

// What the server said; 'unknown' until /api/session answers (or when it could not be reached).
type ServerSession = { known: false } | { known: true; info: SessionInfo | null };
const UNKNOWN: ServerSession = { known: false };
let server: ServerSession = UNKNOWN;
const readServer = () => server;

export function setSessionHint(wallet: string | null) {
  if (wallet) window.localStorage.setItem(KEY, wallet);
  else {
    window.localStorage.removeItem(KEY);
    server = { known: true, info: null };
  }
  notify();
}

/** Ask the server who is signed in. Network/server errors keep the current state (and the hint). */
export async function refreshSession(): Promise<void> {
  const r = await fetchSession();
  if (r.kind === 'ok') {
    window.localStorage.setItem(KEY, r.session.wallet);
    server = { known: true, info: r.session };
  } else if (r.kind === 'unauthorized') {
    window.localStorage.removeItem(KEY);
    server = { known: true, info: null };
  } else return;
  notify();
}

export type SignInOutcome = { ok: true } | { ok: false; message: string };

const failureText = (f: Failure) =>
  f.kind === 'rate_limited'
    ? 'Too many sign-in attempts. Wait a minute and try again.'
    : f.kind === 'network'
      ? 'Could not reach the server. Check your connection and try again.'
      : f.kind === 'unauthorized'
        ? 'The signature could not be verified. Try signing in again.'
        : f.kind === 'misconfigured'
          ? 'This deployment is misconfigured, so sign-in is unavailable. The missing setting is named in the server logs.'
          : 'Sign-in is not available right now. Try again in a few minutes.';

type Ctx = {
  client: WalletClient;
  /** Signed-in wallet: the server's answer, or the local hint until it arrives. */
  session: string | null;
  /** Plan and limit from the server; null while unknown or signed out. */
  info: SessionInfo | null;
  refresh: () => Promise<void>;
  signIn: () => Promise<SignInOutcome>;
  signOut: () => Promise<SignInOutcome>;
};
const WalletContext = createContext<Ctx | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const c = getClient();
  const hint = useSyncExternalStore(subscribe, readHint, () => null);
  const srv = useSyncExternalStore(subscribe, readServer, () => UNKNOWN);
  const session = srv.known ? (srv.info?.wallet ?? null) : hint;
  const info = srv.known ? srv.info : null;

  useEffect(() => {
    void refreshSession();
  }, []);

  const signIn = useCallback(async (): Promise<SignInOutcome> => {
    const connected = c.wallet.getState().connected;
    if (!connected) return { ok: false, message: 'Connect a wallet first.' };
    const address = connected.account.address;
    const nonce = await fetchNonce();
    if (typeof nonce !== 'string') return { ok: false, message: failureText(nonce) };
    const message = buildSignInMessage({ domain: window.location.host, address, nonce, issuedAt: new Date().toISOString() });
    let signature: string;
    try {
      const bytes = await c.wallet.signMessage(new TextEncoder().encode(message));
      signature = getBase58Decoder().decode(bytes);
    } catch {
      return { ok: false, message: 'The wallet did not sign the message, so you are not signed in. Nothing was sent or spent. Try again, or use a wallet that supports message signing.' };
    }
    const v = await verifySignIn({ message, signature, address });
    if (v.kind !== 'ok') return { ok: false, message: failureText(v) };
    setSessionHint(v.wallet);
    await refreshSession();
    return { ok: true };
  }, [c]);

  const signOut = useCallback(async (): Promise<SignInOutcome> => {
    // keep the hint if the server did not confirm: the session cookie may still be valid
    if (!(await logout())) return { ok: false, message: 'Sign-out did not go through. Check your connection and try again.' };
    setSessionHint(null);
    try {
      await c.wallet.disconnect();
    } catch {
      // already disconnected
    }
    return { ok: true };
  }, [c]);

  const value = useMemo(() => ({ client: c, session, info, refresh: refreshSession, signIn, signOut }), [c, session, info, signIn, signOut]);
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWalletContext(): Ctx {
  const v = useContext(WalletContext);
  if (!v) throw new Error('useWalletContext must be used inside <WalletProvider>');
  return v;
}
