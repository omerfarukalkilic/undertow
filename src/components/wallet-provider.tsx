'use client';

import { createClient, getBase58Decoder } from '@solana/kit';
import { walletWithoutSigner } from '@solana/kit-plugin-wallet';
import { createContext, useCallback, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { fetchNonce, logout, verifySignIn, type Failure } from '@/lib/api-client';
import { buildSignInMessage } from '@/lib/auth/message';

/*
 * Wallet-standard connection (@solana/kit-plugin-wallet) plus our Sign-In With Solana session.
 * The session itself is an httpOnly cookie; the browser only keeps a hint of which wallet signed in
 * (localStorage) so the header can say so. A 401 from any API clears the hint.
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
const readSession = () => window.localStorage.getItem(KEY);
export function setSessionHint(wallet: string | null) {
  if (wallet) window.localStorage.setItem(KEY, wallet);
  else window.localStorage.removeItem(KEY);
  listeners.forEach((l) => l());
}

export type SignInOutcome = { ok: true } | { ok: false; message: string };

const failureText = (f: Failure) =>
  f.kind === 'rate_limited'
    ? 'Too many sign-in attempts. Wait a minute and try again.'
    : f.kind === 'network'
      ? 'Could not reach the server. Check your connection and try again.'
      : f.kind === 'unauthorized'
        ? 'The signature could not be verified. Try signing in again.'
        : 'Sign-in is not available right now. Try again in a few minutes.';

type Ctx = { client: WalletClient; session: string | null; signIn: () => Promise<SignInOutcome>; signOut: () => Promise<SignInOutcome> };
const WalletContext = createContext<Ctx | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const c = getClient();
  const session = useSyncExternalStore(subscribe, readSession, () => null);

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

  const value = useMemo(() => ({ client: c, session, signIn, signOut }), [c, session, signIn, signOut]);
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWalletContext(): Ctx {
  const v = useContext(WalletContext);
  if (!v) throw new Error('useWalletContext must be used inside <WalletProvider>');
  return v;
}
