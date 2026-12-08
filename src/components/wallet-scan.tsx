'use client';

import { isAddress } from '@solana/kit';
import { useConnectedWallet } from '@solana/kit-plugin-wallet/react';
import Link from 'next/link';
import { useId, useState, type FormEvent } from 'react';
import { Address } from '@/components/address';
import { Button } from '@/components/button';
import { GlossaryTerm } from '@/components/glossary-term';
import { LevelBadge } from '@/components/level-badge';
import { quickDisplay } from '@/lib/risk-display';
import { Notice } from '@/components/notice';
import { WalletPicker } from '@/components/wallet-connect';
import { useWalletContext } from '@/components/wallet-provider';
import { scan, type FailureKind, type ScanResult } from '@/lib/api-client';
import { formatAmount, shortAddress } from '@/lib/format';
import type { Authority, AuthorityState, QuickItem } from '@/lib/wallet-scan';

type State = { kind: 'idle' } | { kind: 'loading' } | ({ kind: 'done' } & ScanResult) | { kind: 'failed'; failure: FailureKind };

const FAILURE_TEXT: Partial<Record<FailureKind, string>> = {
  invalid: 'That is not a valid Solana wallet address.',
  rate_limited: 'Too many scans. Wait a minute, then try again.',
  upstream: 'CoinGecko or the Solana RPC did not respond. Try again in a minute.',
  network: 'Could not reach the server. Check your connection and try again.',
  misconfigured: 'This site is not fully set up yet, so this is unavailable. Try again later.',
};

const AUTH_TEXT: Record<AuthorityState, string> = { open: 'open', revoked: 'revoked', unknown: 'unknown' };

/** Quick check: free, no AI. Scans the connected wallet (or the signed-in one), or a pasted address. */
export function WalletScan({ initial }: { initial?: ScanResult }) {
  const { client, session } = useWalletContext();
  const connected = useConnectedWallet(client);
  const inputId = useId();
  const [address, setAddress] = useState('');
  const [state, setState] = useState<State>(initial ? { kind: 'done', ...initial } : { kind: 'idle' });

  const start = async (addr: string) => {
    setState({ kind: 'loading' });
    const r = await scan(addr);
    setState(r.kind === 'ok' ? { kind: 'done', wallet: r.wallet, items: r.items, truncated: r.truncated } : { kind: 'failed', failure: r.kind });
  };
  const onPaste = (e: FormEvent) => {
    e.preventDefault();
    const a = address.trim();
    if (!isAddress(a)) setState({ kind: 'failed', failure: 'invalid' });
    else void start(a);
  };

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        {session ? (
          // signed in: the server always scans the session wallet, whatever address is posted
          <div className="space-y-2">
            <Button variant="primary" disabled={state.kind === 'loading'} onClick={() => void start(session)}>
              {state.kind === 'loading' ? 'Scanning…' : `Scan signed-in wallet ${shortAddress(session)}`}
            </Button>
            <p className="text-xs text-muted">While you are signed in, scans use your signed-in wallet. Sign out to scan another address.</p>
          </div>
        ) : (
          <>
            <WalletPicker intro="Connect your wallet to list the tokens it holds. This only reads public balances." />
            {connected && (
              <Button variant="primary" disabled={state.kind === 'loading'} onClick={() => void start(connected.account.address)}>
                {state.kind === 'loading' ? 'Scanning…' : `Scan wallet ${shortAddress(connected.account.address)}`}
              </Button>
            )}
          </>
        )}
        {!session && (
        <form onSubmit={onPaste} className="space-y-2">
          <label htmlFor={inputId} className="block text-sm font-medium">
            Or paste any wallet address
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id={inputId}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              className="min-h-11 w-full min-w-0 rounded-md border border-border bg-background px-3 font-mono text-base"
            />
            <Button type="submit" disabled={state.kind === 'loading'}>
              Scan address
            </Button>
          </div>
        </form>
        )}
      </div>

      <div aria-live="polite">
        {state.kind === 'loading' && <p className="text-muted">Reading balances and checking up to 50 tokens. This can take 10–20 s…</p>}
        {state.kind === 'failed' && (
          <Notice tone="error" title="The scan did not run">
            {FAILURE_TEXT[state.failure] ?? 'Scanning is not available right now. Try again in a few minutes.'}
          </Notice>
        )}
        {state.kind === 'done' && <ScanList wallet={state.wallet} items={state.items} truncated={state.truncated} />}
      </div>
    </div>
  );
}

function ScanList({ wallet, items, truncated }: ScanResult) {
  const [selectedMint, setSelectedMint] = useState<string | null>(null);
  const selected = items.find(item => item.mint === selectedMint) ?? items[0];
  return (
    <section aria-labelledby="scan-h" className="space-y-3">
      <div>
        <h2 id="scan-h" className="text-xl font-bold tracking-tight">
          Quick check, not a full analysis
        </h2>
        <p className="mt-1 text-sm text-muted">
          Wallet <Address value={wallet} label="wallet address" />. A quick check runs a few fast signals without the AI agent and is free.
          Signals it skips are marked “not checked”; open the full analysis for the complete picture.
          {truncated && ' Showing the 50 largest holdings.'}
        </p>
      </div>
      {items.length === 0 ? (
        <Notice title="No tokens found">This wallet holds no SPL tokens with a balance.</Notice>
      ) : (
        <div className="studio-grid holdings-grid">
          <div className="wallet-holdings"><h3>Holdings</h3>
            <div className="hold-head"><span>Token</span><span>Holding</span><span>Quick check</span></div>
            {items.map(it => <button type="button" key={it.mint} aria-pressed={selected?.mint===it.mint} onClick={()=>setSelectedMint(it.mint)}>
              <b>{it.name ?? it.symbol ?? shortAddress(it.mint)}</b><span>{formatAmount(it.uiAmount)}</span>
              <span>{listLabel(it)}</span>
            </button>)}
          </div>
          {selected && <aside className="studio-paper"><span className="paper-kicker">◆　Selected holding</span><ScanItem it={selected}/></aside>}
        </div>
      )}
    </section>
  );
}

// legacy cache entries may lack `authority` (the server normalises too; this keeps the page from crashing)
const UNKNOWN_AUTH: Authority = { mint: 'unknown', freeze: 'unknown' };

function ScanItem({ it }: { it: QuickItem }) {
  const auth = it.authority ?? UNKNOWN_AUTH;
  const title = it.symbol ?? it.name ?? null;
  return (
    <div className="holding-detail">
      <div className="min-w-0 space-y-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-semibold break-words">{title ?? 'Unnamed token'}</span>
          {it.name && it.name !== title && <span className="break-words text-muted">{it.name}</span>}
        </p>
        <p className="flex flex-wrap items-center gap-x-3 text-sm">
          <Address value={it.mint} label="mint address" />
          <span className="font-mono text-muted tabular-nums">{formatAmount(it.uiAmount)} held</span>
        </p>
        <p className="text-sm">
          <GlossaryTerm term="mint authority">Mint authority</GlossaryTerm>: <span className="font-medium">{AUTH_TEXT[auth.mint] ?? 'unknown'}</span>
          {' · '}
          <GlossaryTerm term="freeze authority">Freeze authority</GlossaryTerm>: <span className="font-medium">{AUTH_TEXT[auth.freeze] ?? 'unknown'}</span>
        </p>
        {it.notChecked.length > 0 && <p className="text-xs text-muted">{it.notChecked.length} signal{it.notChecked.length === 1 ? '' : 's'} not checked in quick mode.</p>}
        {it.unavailable.length > 0 && <p className="text-xs text-muted">{it.unavailable.length} signal{it.unavailable.length === 1 ? '' : 's'} unavailable (data source or API plan).</p>}
      </div>
      <div className="flex flex-col items-start gap-2 sm:items-end">
        <QuickLevel it={it} />
        <Link href={`/token/${encodeURIComponent(it.mint)}`} className="text-sm text-accent underline-offset-4 hover:underline">
          Full analysis<span className="sr-only"> of {title ?? it.mint}</span>
        </Link>
      </div>
    </div>
  );
}

const listLabel = (it: QuickItem) => {
  const d = quickDisplay(it);
  return d.kind === 'failed' ? 'Unavailable' : d.kind === 'no_market' ? 'No market data' : d.kind === 'not_rated' ? 'Partial' : d.kind === 'no_flags' ? 'No flags yet' : d.level;
};

function QuickLevel({ it }: { it: QuickItem }) {
  const d = quickDisplay(it);
  if (d.kind === 'failed') return <span className="text-sm font-medium">Check failed, try again later</span>;
  if (d.kind === 'no_market') {
    return (
      <span className="text-sm sm:text-right">
        <span className="block font-medium">No market data</span>
        <span className="block text-xs text-muted">No trading pool found: very new, very small, or an airdropped spam token.</span>
      </span>
    );
  }
  if (d.kind === 'not_rated') return <span className="text-sm font-medium">Partial data, no level shown</span>;
  // the quick check skips holders, trades and price history: finding nothing is not a Low rating
  if (d.kind === 'no_flags') {
    return (
      <span className="text-sm sm:text-right">
        <span className="block font-medium">No flags in the quick check</span>
        <span className="block text-xs text-muted">Not a Low rating: run the full analysis for holders, trades and price history.</span>
      </span>
    );
  }
  return (
    <span className="text-sm sm:text-right">
      <LevelBadge level={d.level} size="sm" />
      <span className="block text-xs text-muted">Quick check: the full analysis can only rate it the same or higher.</span>
    </span>
  );
}
