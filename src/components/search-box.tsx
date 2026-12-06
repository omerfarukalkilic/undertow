'use client';

import { isAddress } from '@solana/kit';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { Address } from '@/components/address';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { search, type FailureKind } from '@/lib/api-client';
import { formatUsd } from '@/lib/format';
import type { SearchResult } from '@/lib/search';

type State =
  | { kind: 'idle' }
  | { kind: 'loading'; q: string }
  | { kind: 'results'; q: string; results: SearchResult[] }
  | { kind: 'failed'; q: string; failure: FailureKind };

const FAILURE_TEXT: Partial<Record<FailureKind, string>> = {
  invalid: 'Type 2 to 40 characters, or paste a full mint address.',
  rate_limited: 'Too many searches. Wait a minute, then search again.',
  upstream: 'CoinGecko search did not respond. Try again in a minute.',
  network: 'Could not reach the server. Check your connection and try again.',
  misconfigured: 'This deployment is misconfigured: a required server setting is missing (see the server logs).',
};

/** Search-first entry: a mint address opens the report; anything else lists every match, never auto-selected. */
export function SearchBox({ initial, compact = false }: { compact?: boolean; initial?: { q: string; results: SearchResult[] } }) {
  const router = useRouter();
  const inputId = useId();
  const [q, setQ] = useState(initial?.q ?? '');
  const [state, setState] = useState<State>(initial ? { kind: 'results', ...initial } : { kind: 'idle' });

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const query = q.trim();
    if (isAddress(query)) {
      router.push(`/token/${encodeURIComponent(query)}`);
      return;
    }
    if (query.length < 2 || query.length > 40) {
      setState({ kind: 'failed', q: query, failure: 'invalid' });
      return;
    }
    setState({ kind: 'loading', q: query });
    const r = await search(query);
    setState(r.kind === 'ok' ? { kind: 'results', q: query, results: r.results } : { kind: 'failed', q: query, failure: r.kind });
  };

  return (
    <div className={compact ? "studio-search" : "space-y-6"} onKeyDown={e => { if (compact && e.key === "Escape") setState({ kind: "idle" }); }}>
      <form onSubmit={onSubmit} role="search" className="space-y-2">
        <label htmlFor={inputId} className={compact ? "sr-only" : "block text-lg font-semibold"}>
          Token name or mint address
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id={inputId}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={64}
            autoComplete="off"
            spellCheck={false}
            placeholder={compact ? "Search token or mint" : "BONK or DezXAZ8z7Pnrn…"}
            className="min-h-12 w-full min-w-0 rounded-md border border-border bg-background px-4 text-base placeholder:text-muted"
          />
          <Button type="submit" variant="primary" className="min-h-12 px-6" disabled={state.kind === 'loading'}>
            {state.kind === 'loading' ? 'Searching…' : 'Search'}
          </Button>
        </div>
        {!compact && <p className="text-sm text-muted">Search and cached reports are free. A new full analysis uses one daily credit.</p>}
      </form>

      <div aria-live="polite" className={compact && state.kind !== "idle" ? "search-popover" : undefined}>
        {compact && state.kind !== "idle" && <button className="float-right px-2" type="button" aria-label="Close results" onClick={() => setState({ kind: "idle" })}>×</button>}
        {state.kind === 'loading' && <p className="text-muted">Searching Solana pools for “{state.q}”…</p>}
        {state.kind === 'failed' && (
          <Notice tone="error" title="Search did not run">
            {FAILURE_TEXT[state.failure] ?? 'Search is not available right now. Try again in a few minutes.'}
          </Notice>
        )}
        {state.kind === 'results' && <Results q={state.q} results={state.results} />}
      </div>
    </div>
  );
}

function Results({ q, results }: { q: string; results: SearchResult[] }) {
  if (!results.length) {
    return (
      <Notice title={`No Solana tokens match “${q}”`}>
        Check the spelling, try the ticker symbol, or paste the mint address from the project’s official site.
      </Notice>
    );
  }
  const names = results.map((r) => (r.symbol ?? r.name ?? '').toLowerCase());
  const dupes = names.some((n, i) => n && names.indexOf(n) !== i);
  return (
    <section aria-labelledby="results-h" className="space-y-3">
      <h2 id="results-h" className="font-semibold">
        {results.length} match{results.length === 1 ? '' : 'es'} for “{q}”
      </h2>
      {dupes && (
        <p className="text-sm text-muted">
          Several tokens share a name or symbol. Copycat tokens use this to trick buyers: compare the mint address with the one the
          project publishes.
        </p>
      )}
      <ul className="border-t border-rule">
        {results.map((r) => (
          <li key={r.mint} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 border-b border-rule py-3">
            <div className="min-w-0">
              <Link href={`/token/${encodeURIComponent(r.mint)}`} className="font-semibold text-accent underline-offset-4 hover:underline">
                {r.symbol ?? 'Unknown symbol'}
                <span className="sr-only">, open report</span>
              </Link>
              {r.name && r.name !== r.symbol && <span className="ml-2 break-words text-muted">{r.name}</span>}
              <div>
                <Address value={r.mint} label="mint address" />
              </div>
            </div>
            <div className="text-right text-sm">
              <div className="font-mono tabular-nums">{r.poolCount > 0 ? formatUsd(r.liquidityUsd) : '—'}</div>
              <div className="text-xs text-muted">
                {r.poolCount > 0 ? `liquidity, ${r.poolCount} pool${r.poolCount === 1 ? '' : 's'}` : 'liquidity not loaded'}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
