'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/button';
import { LevelBadge, NotRatedBadge } from '@/components/level-badge';
import { Notice } from '@/components/notice';
import { ChangeLine } from '@/components/report/revisit-card';
import { SignInPanel } from '@/components/wallet-connect';
import { refreshSession, useWalletContext } from '@/components/wallet-provider';
import { checkNow, type Failure, fetchWatch, sendInboxFeedback, setWatched, type WatchView } from '@/lib/api-client';
import { evidenceJson, shortAddress, utcLong, utcShort } from '@/lib/format';
import { driversShort, ruleText } from '@/lib/level-why';
import { changeKey, type SavedRecord, txHashOf } from '@/lib/watch/records';
import type { InboxItem } from '@/lib/watch/store';

const tokenName = (t: { name: string | null; symbol: string | null; mint: string }) => t.name ?? t.symbol ?? shortAddress(t.mint);

function Feedback({ id }: { id: string }) {
  const [sent, setSent] = useState<boolean | null>(null);
  if (sent !== null) return <span className="text-sm text-muted">{sent ? 'Thanks, noted.' : 'Could not send. Try again later.'}</span>;
  const send = async (useful: boolean) => setSent(await sendInboxFeedback(id, useful));
  return (
    <span className="watch-feedback text-sm text-muted">
      Worth knowing?{' '}
      <Button variant="quiet" className="px-1" onClick={() => void send(true)}>
        Yes
      </Button>
      <Button variant="quiet" className="px-1" onClick={() => void send(false)}>
        No
      </Button>
    </span>
  );
}

/** What the check saw when it found the change: kept with the notification, so it does not depend on a later report. */
function RecordsAtDetection({ records }: { records: SavedRecord[] }) {
  return (
    <details className="watch-records">
      <summary>Records at detection ({records.length})</summary>
      {records.map((r) => {
        const rows = r.items ?? [];
        const txs = rows.map(txHashOf).filter((h): h is string => !!h);
        const raw = evidenceJson(r.items ?? r.value ?? null);
        return (
          <section key={r.id} className="space-y-1">
            <h4 className="text-sm font-medium">
              {r.label} <span className="font-mono text-xs text-muted">{r.source}</span>
            </h4>
            <p className="text-xs text-muted">
              Collected <time dateTime={r.fetchedAt}>{utcLong(r.fetchedAt)}</time>
              {r.omitted ? ` · ${r.omitted} more ${r.items ? 'rows' : 'record'} not kept` : ''}
            </p>
            {txs.length > 0 && (
              <p className="flex flex-wrap gap-x-3 text-sm">
                {txs.map((h) => (
                  <a key={h} href={`https://solscan.io/tx/${h}`} target="_blank" rel="noopener noreferrer" className="font-mono text-accent underline underline-offset-2">
                    tx {shortAddress(h, 6, 6)} ↗
                  </a>
                ))}
              </p>
            )}
            {(r.items || r.value !== undefined) && <pre>{raw.text}</pre>}
          </section>
        );
      })}
    </details>
  );
}

export function InboxEntry({ item, fresh }: { item: InboxItem; fresh: boolean }) {
  return (
    <li className="watch-item">
      <div className="watch-item-head">
        <Link href={`/token/${item.mint}`} className="font-medium text-accent underline underline-offset-2">
          {tokenName(item)}
        </Link>
        {fresh && <span className="watch-new">New</span>}
        <span className="text-sm text-muted">
          Found <time dateTime={item.at} title={utcLong(item.at)}>{utcShort(item.at)}</time>, compared with the check of{' '}
          <time dateTime={item.since} title={utcLong(item.since)}>{utcShort(item.since)}</time>
        </span>
      </div>
      <ul className="studio-revisit-lines">
        {item.changes.map((c, i) => {
          const recs = item.records?.[changeKey(c) ?? ''];
          return (
            <ChangeLine key={i} c={c}>
              {recs?.length ? <RecordsAtDetection records={recs} /> : null}
            </ChangeLine>
          );
        })}
      </ul>
      <div className="watch-item-foot">
        <Link href={`/token/${item.mint}`} className="text-sm text-accent underline underline-offset-2">
          Open the token&apos;s current report →
        </Link>
        <Feedback id={item.id} />
      </div>
    </li>
  );
}

const failureText = (f: Failure) =>
  f.kind === 'rate_limited'
    ? 'Checked less than 15 minutes ago. Try again later.'
    : f.kind === 'quota'
      ? 'You have reached today\'s limit of new token checks. Try again tomorrow.'
      : f.kind === 'upstream' ? 'Market data could not be fetched. Try again later.' : 'That did not go through. Try again.';

const noSubscribe = () => () => {};

/** Watched tokens, today's changes worth a look, check now and remove. */
export function WatchList() {
  const { session } = useWalletContext();
  // the page is prerendered without a session: render the sign-in panel only after hydration (wallet state is client-only)
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  const [view, setView] = useState<WatchView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const apply = useCallback((r: Awaited<ReturnType<typeof fetchWatch>>) => {
    if (r.kind === 'ok') {
      setView(r.view);
      setError(null);
      void refreshSession(); // the inbox is read now: clear the header badge
    } else if (r.kind === 'unauthorized') {
      // the session ended (expired or signed out elsewhere): re-read it, so the sign-in panel replaces "Checking…"
      setError(null);
      void refreshSession();
    } else setError('The watchlist could not be loaded. Reload the page to try again.');
  }, []);
  const load = useCallback(async () => apply(await fetchWatch()), [apply]);

  useEffect(() => {
    if (!session) return;
    let live = true;
    void fetchWatch().then((r) => live && apply(r));
    return () => {
      live = false;
    };
  }, [session, apply]);

  if (!hydrated)
    return (
      <p role="status" className="text-muted">
        Loading your watchlist…
      </p>
    );
  if (!session)
    return (
      <Notice title="Sign in to keep a watchlist">
        <SignInPanel />
      </Notice>
    );
  if (error) return <Notice tone="error" title={error} />;
  if (!view)
    return (
      <p role="status" className="text-muted">
        Checking your tokens…
      </p>
    );

  const act = async (mint: string, fn: () => Promise<string | null>) => {
    setBusy(mint);
    const note = await fn();
    setNotes((n) => ({ ...n, [mint]: note ?? '' }));
    await load();
    setBusy(null);
  };
  const check = (mint: string) =>
    act(mint, async () => {
      const r = await checkNow(mint);
      return r.kind === 'ok' ? (r.notified ? 'Change found, see above.' : 'Checked: nothing worth a look.') : failureText(r);
    });
  const remove = (mint: string) =>
    act(mint, async () => {
      const r = await setWatched(mint, false);
      return r.kind === 'ok' ? null : 'Could not remove. Try again.';
    });

  return (
    <div className="watch-board">
      <p className="max-w-prose text-muted">
        {view.tokens.length} of {view.limit} tokens.{' '}
        {view.plan === 'pro'
          ? 'Checked by a daily job at 06:00 UTC (up to 60 tokens per run across all Pro lists); the header shows new changes.'
          : 'Checked when you open this page. Pro watches 12 tokens and checks them every day.'}{' '}
        Checks use code-computed signals only (no AI) and report a change once: a higher risk level, a signal that turned high or critical, or a
        new large sell, developer sell or liquidity drop.
      </p>

      <section aria-labelledby="changes-h" className="watch-panel space-y-4">
        <h2 id="changes-h" className="section-title">
          Changes worth a look
        </h2>
        {view.inbox.items.length ? (
          <ol className="space-y-4">
            {view.inbox.items.map((it, i) => (
              <InboxEntry key={it.id} item={it} fresh={i < view.inbox.unread} />
            ))}
          </ol>
        ) : (
          <p className="text-muted">Nothing yet. A change shows up here after a token&apos;s second check.</p>
        )}
      </section>

      <section aria-labelledby="tokens-h" className="watch-panel space-y-4">
        <h2 id="tokens-h" className="section-title">
          Watched tokens
        </h2>
        {view.tokens.length ? (
          <ul className="watch-tokens">
            {view.tokens.map((t) => (
              <li key={t.mint}>
                <Link href={`/token/${t.mint}`} className="font-medium text-accent underline underline-offset-2">
                  {tokenName(t)}
                </Link>
                <span className="watch-level">
                  {t.level === null ? <span className="text-sm text-muted">Not checked yet</span> : t.level === 'Not rated' ? <NotRatedBadge size="sm" /> : <LevelBadge level={t.level} size="sm" />}
                  {t.why && t.why.drivers.length > 0 && (
                    <span className="markets-risk-why" title={ruleText(t.why)}>
                      <span className="sr-only">Why: </span>
                      {driversShort(t.why)}
                    </span>
                  )}
                </span>
                <span className="text-sm text-muted">{t.checkedAt ? <>Checked <time dateTime={t.checkedAt}>{utcShort(t.checkedAt)}</time></> : ''}</span>
                <span className="watch-token-actions">
                  <Button disabled={busy === t.mint} onClick={() => void check(t.mint)}>
                    Check now<span className="sr-only"> {tokenName(t)}</span>
                  </Button>
                  <Button variant="quiet" disabled={busy === t.mint} onClick={() => void remove(t.mint)}>
                    Remove<span className="sr-only"> {tokenName(t)}</span>
                  </Button>
                </span>
                <span role="status" className="watch-note text-sm text-muted empty:hidden">
                  {notes[t.mint]}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">
            No tokens yet. Open a token report and press <b>Watch</b>.
          </p>
        )}
      </section>
    </div>
  );
}
