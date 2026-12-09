import Link from 'next/link';
import { Suspense } from 'react';
import { LevelBadge, NotRatedBadge } from '@/components/level-badge';
import { TokenIcon } from '@/components/token-icon';
import { formatAge, formatNum, formatPrice, formatUsd, utcLong } from '@/lib/format';
import type { MarketRow } from '@/lib/markets';
import type { MarketRisk } from '@/lib/market-risk';
import { driversShort, ruleText } from '@/lib/level-why';
import { checkedAgo, fullDisplay, quickDisplay, RISK_GROUPS, riskGroup, type RiskDisplay, type RiskGroup } from '@/lib/risk-display';

/*
 * Rows render at once; the risk column streams in. A token with a cached full analysis shows that level (the same
 * one its page shows). Otherwise the quick check (cached 15 min per token), which reads only authorities and market
 * data: it shows a level only when it found something (a floor, labelled "quick"), never a quick Low.
 */
type RiskMap = Map<string, MarketRisk>;

const displayOf = (r: MarketRisk | undefined): RiskDisplay => (r?.kind === 'full' ? fullDisplay(r.level) : quickDisplay(r?.item));
const groupOf = (r: MarketRisk | undefined) => riskGroup(displayOf(r));

export function MarketsTable({
  rows,
  fetchedAt,
  quick,
  caption,
  level = null,
  hrefFor,
}: {
  rows: MarketRow[];
  fetchedAt: string;
  quick: Promise<RiskMap>;
  caption: string;
  /** Show only the tokens in this risk group (the list waits for the risk column first). */
  level?: RiskGroup | null;
  /** The page URL for a level filter (null = all), keeping the current tab. Without it there is no filter (the home list). */
  hrefFor?: (level: RiskGroup | null) => string;
}) {
  const at = Date.parse(fetchedAt);
  return (
    <div className="space-y-3">
      {hrefFor && (
        <Suspense fallback={<p className="markets-levels-wait text-sm text-muted">Counting risk levels…</p>}>
          <LevelFilter quick={quick} rows={rows} level={level} hrefFor={hrefFor} />
        </Suspense>
      )}
      {level && hrefFor ? (
        <Suspense fallback={<p role="status" className="text-sm text-muted">Sorting the list by risk level…</p>}>
          <FilteredTable rows={rows} at={at} quick={quick} caption={caption} level={level} hrefFor={hrefFor} />
        </Suspense>
      ) : (
        <Table rows={rows} at={at} quick={quick} caption={caption} />
      )}
    </div>
  );
}

/** Level counts over the whole list; each one filters the table. Empty groups are left out (unless selected). */
async function LevelFilter({ quick, rows, level, hrefFor }: { quick: Promise<RiskMap>; rows: MarketRow[]; level: RiskGroup | null; hrefFor: (l: RiskGroup | null) => string }) {
  const risk = await quick;
  const count = new Map<RiskGroup, number>();
  for (const r of rows) {
    const g = groupOf(risk.get(r.mint));
    if (g) count.set(g, (count.get(g) ?? 0) + 1);
  }
  const shown = RISK_GROUPS.filter((g) => (count.get(g.id) ?? 0) > 0 || g.id === level);
  return (
    <nav aria-label="Filter by risk level" className="markets-levels">
      <Link href={hrefFor(null)} aria-current={level === null ? 'true' : undefined}>
        All <b>{rows.length}</b>
      </Link>
      {shown.map((g) => (
        <Link key={g.id} href={hrefFor(g.id)} data-level={g.id} aria-current={g.id === level ? 'true' : undefined}>
          {g.label} <b>{count.get(g.id) ?? 0}</b>
        </Link>
      ))}
    </nav>
  );
}

async function FilteredTable(props: { rows: MarketRow[]; at: number; quick: Promise<RiskMap>; caption: string; level: RiskGroup; hrefFor: (l: RiskGroup | null) => string }) {
  const risk = await props.quick;
  const rows = props.rows.filter((r) => groupOf(risk.get(r.mint)) === props.level);
  const label = RISK_GROUPS.find((g) => g.id === props.level)!.label;
  if (!rows.length)
    return (
      <p className="text-sm text-muted">
        No token in this list is at {label} right now. <Link href={props.hrefFor(null)} className="text-accent underline underline-offset-2">Show all</Link>
      </p>
    );
  return <Table rows={rows} at={props.at} quick={props.quick} caption={`${props.caption}, ${label} only`} />;
}

function Table({ rows, at, quick, caption }: { rows: MarketRow[]; at: number; quick: Promise<RiskMap>; caption: string }) {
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
                  <QuickCell quick={quick} mint={r.mint} now={at} />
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

async function QuickCell({ quick, mint, now }: { quick: Promise<RiskMap>; mint: string; now: number }) {
  const r = (await quick).get(mint);
  const d = displayOf(r);
  const when = r?.kind === 'full' ? r.at : r?.item.checkedAt;
  const ago = checkedAgo(when, now);
  const age = ago && when ? <> · <time dateTime={when} title={utcLong(when)}>{ago}</time></> : null;
  const why = r?.kind === 'full' ? r.why : r?.item.why;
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
          <span className="markets-risk-src">{age}</span>
        </span>
      );
    case 'not_rated':
      return d.source === 'analysed' ? (
        <span className="markets-risk">
          <NotRatedBadge size="sm" />
          <span className="markets-risk-src">analysed{age}</span>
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
            {age}
          </span>
          {why && why.drivers.length > 0 && (
            <span className="markets-risk-why" title={ruleText(why)}>
              <span className="sr-only">Why: </span>
              {driversShort(why)}
            </span>
          )}
        </span>
      );
  }
}
