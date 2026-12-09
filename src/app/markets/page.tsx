import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { AutoRefresh } from '@/components/auto-refresh';
import { MarketsTable } from '@/components/markets-table';
import { Notice } from '@/components/notice';
import { COINGECKO_API_URL } from '@/lib/site';
import { utcLong } from '@/lib/format';
import { loadMarketList, type MarketKind } from '@/lib/markets';
import { marketRisk } from '@/lib/market-risk';
import { isRiskGroup, type RiskGroup } from '@/lib/risk-display';

export const metadata: Metadata = {
  title: 'Markets',
  description: 'Trending and new Solana tokens from CoinGecko, each with a quick code-only risk check. Open one for the full analysis.',
};

const TABS: Array<{ kind: MarketKind; label: string }> = [
  { kind: 'trending', label: 'Trending' },
  { kind: 'new', label: 'New pools' },
];

export default function MarketsPage({ searchParams }: PageProps<'/markets'>) {
  return (
    <div className="markets-page space-y-6">
      <div className="space-y-2">
        <h1 className="page-title">Solana markets</h1>
        <p className="page-lead">
          What is trending on Solana right now, and the newest pools. Each token gets a quick check (mint and freeze authority, liquidity and
          market signals, computed by code, no AI). Open a token for the full analysis: what happened to it, with sources.
        </p>
      </div>
      <Suspense fallback={<p className="text-sm text-muted">Loading the market list…</p>}>
        <Markets searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Markets({ searchParams }: Pick<PageProps<'/markets'>, 'searchParams'>) {
  // live data on every request (the list itself is cached 60 s in KV), never prerendered
  await connection();
  const { tab, level: rawLevel } = await searchParams;
  const kind: MarketKind = tab === 'new' ? 'new' : 'trending';
  const level = isRiskGroup(rawLevel) ? rawLevel : null;
  const hrefFor = (k: MarketKind, l: RiskGroup | null) => {
    const q = new URLSearchParams({ ...(k === 'new' ? { tab: k } : {}), ...(l ? { level: l } : {}) }).toString();
    return q ? `/markets?${q}` : '/markets';
  };
  const result = await loadMarketList(kind);
  const list = result.ok ? result.list : null;
  return (
    <div className="space-y-4">
      <nav aria-label="Market lists" className="markets-tabs">
        {TABS.map((t) => (
          <Link key={t.kind} href={hrefFor(t.kind, level)} aria-current={t.kind === kind ? 'page' : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      {!result.ok && result.reason === 'misconfigured' ? (
        <Notice tone="error" title="The market list is unavailable">
          This site is not fully set up yet, so the market list cannot be loaded. Try again later.
        </Notice>
      ) : !list ? (
        <Notice tone="error" title="The market list could not be loaded">
          CoinGecko did not answer. The page tries again on its own every minute; you can still search for a token by name or address.
        </Notice>
      ) : list.rows.length === 0 ? (
        <Notice title="No tokens in this list right now">Try the other list, or search for a token.</Notice>
      ) : (
        <MarketsTable
          rows={list.rows}
          fetchedAt={list.fetchedAt}
          caption={kind === 'trending' ? 'Trending Solana tokens' : 'Newest Solana pools'}
          level={level}
          hrefFor={(l) => hrefFor(kind, l)}
          quick={marketRisk(list.rows.map((r) => r.mint), { cacheKey: `risk:${kind}` }).catch(() => new Map())}
        />
      )}
      <p className="text-xs text-muted">
        Price, 24h, volume, liquidity and buys/sells are for the listed pool; the token page adds up all its pools, so its numbers can
        differ. Updated <time dateTime={list?.fetchedAt}>{list ? utcLong(list.fetchedAt) : '—'}</time>, refreshes every minute. Risk levels are computed by
        Undertow, not CoinGecko. &ldquo;analysed&rdquo; is a full analysis; &ldquo;quick&rdquo; reads only authorities and market data, so it shows a
        level only when it finds one (the full analysis can only rate it the same or higher), and &ldquo;No flags yet&rdquo; is not a Low rating. Not financial advice. Data by{' '}
        <a href={COINGECKO_API_URL} className="text-accent underline underline-offset-2" target="_blank" rel="noopener noreferrer">
          CoinGecko API
        </a>
        .
      </p>
      <AutoRefresh seconds={60} />
    </div>
  );
}
