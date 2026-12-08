import Link from 'next/link';
import { Suspense } from 'react';
import { LevelBadge, NotRatedBadge } from '@/components/level-badge';
import { TokenIcon } from '@/components/token-icon';
import { formatAge, formatNum, formatPrice, formatUsd } from '@/lib/format';
import type { MarketRow } from '@/lib/markets';
import type { MarketRisk } from '@/lib/market-risk';
import { fullDisplay, quickDisplay } from '@/lib/risk-display';

/*
 * Rows render at once; the risk column streams in. A token with a cached full analysis shows that level (the same
 * one its page shows). Otherwise the quick check (cached 15 min per token), which reads only authorities and market
 * data: it shows a level only when it found something (a floor, labelled "quick"), never a quick Low.
 */
export function MarketsTable({
  rows,
  fetchedAt,
  quick,
  caption,
}: {
  rows: MarketRow[];
  fetchedAt: string;
  quick: Promise<Map<string, MarketRisk>>;
  caption: string;
}) {
  const at = Date.parse(fetchedAt);
  return (
    <div className="markets-scroll">
      <table className="markets-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Token</th>
            <th scope="col" className="num">Price</th>
            <th scope="col" className="num">24h</th>
            <th scope="col" className="num">Pool volume 24h</th>
            <th scope="col" className="num">Pool liquidity</th>
            <th scope="col" className="num">Pool age</th>
            <th scope="col" className="num">Buys / sells 24h</th>
            <th scope="col">Risk</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.mint}>
              <th scope="row">
                <Link href={`/token/${r.mint}`} className="markets-token">
                  <TokenIcon url={r.imageUrl} symbol={r.symbol ?? r.name} />
                  <span className="markets-name">{r.name ?? 'Unknown'}</span>
                  <span className="markets-symbol">{r.symbol ?? ''}</span>
                </Link>
              </th>
              <td className="num" data-label="Price">{r.priceUsd === null ? '—' : formatPrice(r.priceUsd)}</td>
              <td className="num" data-label="24h">
                <Change v={r.change24h} />
              </td>
              <td className="num" data-label="Pool volume 24h">{r.volume24h === null ? '—' : formatUsd(r.volume24h)}</td>
              <td className="num" data-label="Pool liquidity">{formatUsd(r.liquidityUsd)}</td>
              <td className="num" data-label="Pool age">{r.poolCreatedAt ? formatAge(at - Date.parse(r.poolCreatedAt)) : '—'}</td>
              <td className="num" data-label="Buys / sells 24h">
                {r.buys24h === null || r.sells24h === null ? '—' : `${formatNum(r.buys24h, 0)} / ${formatNum(r.sells24h, 0)}`}
              </td>
              <td data-label="Risk">
                <Suspense fallback={<span className="text-sm text-muted">Checking…</span>}>
                  <QuickCell quick={quick} mint={r.mint} />
                </Suspense>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// the sign is in the text, so color is never the only cue
export function Change({ v }: { v: number | null }) {
  if (v === null || !Number.isFinite(v)) return <>—</>;
  const tone = v > 0 ? 'text-low' : v < 0 ? 'text-critical' : '';
  return <span className={tone}>{`${v > 0 ? '+' : ''}${formatNum(v, 1)}%`}</span>;
}

async function QuickCell({ quick, mint }: { quick: Promise<Map<string, MarketRisk>>; mint: string }) {
  const r = (await quick).get(mint);
  const d = r?.kind === 'full' ? fullDisplay(r.level) : quickDisplay(r?.item);
  switch (d.kind) {
    case 'failed':
      return <span className="text-sm text-muted">Check failed</span>;
    case 'no_market':
      return <span className="text-sm text-muted">No market data</span>;
    case 'no_flags':
      // holders, trades and price history are not read by the quick check: finding nothing is not a Low rating
      return (
        <span className="text-sm text-muted">
          No flags yet<span className="sr-only">: the quick check found nothing, which is not a Low rating</span>
        </span>
      );
    case 'not_rated':
      return d.source === 'analysed' ? (
        <span className="markets-risk">
          <NotRatedBadge size="sm" />
          <span className="markets-risk-src">analysed</span>
        </span>
      ) : (
        <span className="text-sm text-muted">Not rated</span>
      );
    case 'level':
      return (
        <span className="markets-risk">
          <LevelBadge level={d.level} size="sm" />
          <span className="markets-risk-src">
            {d.source}
            {d.source === 'quick' && <span className="sr-only"> check, at least this level</span>}
          </span>
        </span>
      );
  }
}
