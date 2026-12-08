'use client';

import { useConnect, useConnectedWallet, useIsWalletReady, useWallets } from '@solana/kit-plugin-wallet/react';
import { useRef, useState, useSyncExternalStore } from 'react';
import { Address } from '@/components/address';
import { Button } from '@/components/button';
import { useWalletContext } from '@/components/wallet-provider';
import { shortAddress, utcLong } from '@/lib/format';

const noSubscribe = () => () => {};
/** false during SSR and hydration, true after: wallet discovery only exists in the browser. */
const useMounted = () => useSyncExternalStore(noSubscribe, () => true, () => false);

/** Lists wallet-standard wallets found in this browser, or the connected account. */
export function WalletPicker({ intro }: { intro?: string }) {
  const mounted = useMounted();
  const { client } = useWalletContext();
  const ready = useIsWalletReady(client);
  const wallets = useWallets(client);
  const connected = useConnectedWallet(client);
  const { dispatchAsync: connect, isRunning } = useConnect(client);
  const [error, setError] = useState<string | null>(null);

  // the server cannot see wallets: render the same "looking" state until mounted so hydration matches
  if (!mounted || !ready) return <p className="text-sm text-muted">Looking for wallets in this browser…</p>;
  if (connected) {
    return (
      <p className="text-sm">
        Connected: <Address value={connected.account.address} label="wallet address" />
      </p>
    );
  }
  if (wallets.length === 0) {
    return (
      <p className="text-sm text-muted">
        No Solana wallet found in this browser. Install a wallet that supports Wallet Standard (for example Phantom, Solflare or
        Backpack), then reload this page.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {intro && <p className="text-sm text-muted">{intro}</p>}
      <div className="flex flex-wrap gap-2">
        {wallets.map((w) => (
          <Button
            key={w.name}
            disabled={isRunning}
            onClick={async () => {
              setError(null);
              try {
                await connect(w);
              } catch (e) {
                if ((e as Error)?.name !== 'AbortError') setError(`${w.name} did not connect. Approve the request in the wallet, or try another wallet.`);
              }
            }}
          >
            Connect {w.name}
          </Button>
        ))}
      </div>
      <p role="alert" className="text-sm text-critical empty:hidden">
        {error}
      </p>
    </div>
  );
}

/** Connect (if needed) and sign the sign-in message. Calls onSignedIn after the server accepts it. */
export function SignInPanel({ onSignedIn }: { onSignedIn?: () => void }) {
  const mounted = useMounted();
  const { client, signIn } = useWalletContext();
  const connected = useConnectedWallet(client);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // the server never sees a connected wallet: same first render as WalletPicker until mounted, so hydration matches
  if (!mounted || !connected) return <WalletPicker intro="Connect a wallet first. Signing in only signs a message; it costs nothing and moves no funds." />;
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted">
        Sign a short message with <span className="font-mono">{shortAddress(connected.account.address)}</span> to prove the wallet is
        yours. It costs nothing and moves no funds.
      </p>
      <Button
        variant="primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const r = await signIn();
          setBusy(false);
          if (r.ok) onSignedIn?.();
          else setError(r.message);
        }}
      >
        {busy ? 'Waiting for wallet…' : 'Sign in with wallet'}
      </Button>
      <p role="alert" className="text-sm text-critical empty:hidden">
        {error}
      </p>
    </div>
  );
}

/** Header status: who is signed in, with a sign-out action. */
export function SessionStatus() {
  const { session, info, signOut } = useWalletContext();
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  if (!session) return <div className="studio-wallet-action">
    <button className="studio-connect" onClick={() => dialog.current?.showModal()}>Connect wallet</button>
    <dialog ref={dialog} aria-label="Connect wallet" className="studio-wallet-dialog">
      <form method="dialog"><button aria-label="Close wallet dialog">×</button></form>
      <h2>Connect wallet</h2><SignInPanel onSignedIn={() => dialog.current?.close()} />
    </dialog>
  </div>;
  return (
    <span className="session-status">
      <span className="session-addr">
        <span className="sr-only">Signed in as </span><span className="font-mono">{shortAddress(session)}</span>
      </span>
      {info?.plan === 'pro' && info.proUntil && (
        <span className="pro-badge" title={`Pro until ${utcLong(info.proUntil)}`}>
          Pro<span className="sr-only"> until {utcLong(info.proUntil)}</span>
        </span>
      )}
      <Button
        variant="quiet"
        className="px-1"
        onClick={async () => {
          setError(null);
          const r = await signOut();
          if (!r.ok) setError(r.message);
        }}
      >
        Sign out
      </Button>
      <span role="alert" className="text-critical empty:hidden">
        {error}
      </span>
    </span>
  );
}
