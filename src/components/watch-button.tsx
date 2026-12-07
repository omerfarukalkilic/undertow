'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/button';
import { refreshSession, useWalletContext } from '@/components/wallet-provider';
import { setWatched } from '@/lib/api-client';

/** Watch / unwatch this token (signed in only). The watchlist shows what changed at each check. */
export function WatchButton({ mint }: { mint: string }) {
  const { session, info } = useWalletContext();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  if (!session) return null;
  const on = info?.watching?.includes(mint) ?? false;
  const toggle = async () => {
    setBusy(true);
    setMsg(null);
    const r = await setWatched(mint, !on);
    if (r.kind === 'limit') setMsg(`Your watchlist is full (${r.limit} tokens). Remove one on the watchlist${info?.plan === 'pro' ? '' : ', or go Pro for 12'}.`);
    else if (r.kind === 'in_progress') setMsg('Your watchlist is being changed in another tab. Try again in a moment.');
    else if (r.kind !== 'ok') setMsg('That did not go through. Try again.');
    await refreshSession();
    setBusy(false);
  };
  return (
    <span className="watch-action">
      <Button variant={on ? 'quiet' : 'secondary'} disabled={busy} aria-pressed={on} onClick={() => void toggle()}>
        {busy ? 'Saving…' : on ? '★ Watching' : '☆ Watch'}
      </Button>
      {on && (
        <Link href="/watch" className="text-sm text-accent underline underline-offset-2">
          Watchlist
        </Link>
      )}
      <span role="alert" className="text-sm text-critical empty:hidden">
        {msg}
      </span>
    </span>
  );
}
