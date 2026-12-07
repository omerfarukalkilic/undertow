import Link from 'next/link';
import { headers } from 'next/headers';
import { connection } from 'next/server';
import { Suspense, type ReactNode } from 'react';
import { Change } from '@/components/markets-table';
import { Notice } from '@/components/notice';
import { TokenIcon } from '@/components/token-icon';
import { chartGeometry } from '@/lib/chart';
import { formatAge, formatNum, formatPrice, formatUsd, utcLong, utcShort } from '@/lib/format';
import { COINGECKO_API_URL } from '@/lib/site';
import { clientIp } from '@/lib/auth/request';
import { getKV } from '@/lib/store/kv';
import { rateLimitIp } from '@/lib/store/limits';
import { type ChartRange, OverviewRateLimited, overviewChart, overviewHeader, RANGES, type UpstreamGate } from '@/lib/token-overview';

/*
 * Market overview at the top of a token page: price, a few numbers and a candle chart, all from CoinGecko. No AI, no
 * risk level (that is what the analysis is for); free to view. Server-rendered, the chart is plain SVG.
 */

// This page is public and needs no sign-in, so CoinGecko calls on cache misses are limited per IP (cached views are
// free). A header plus three chart ranges is 5 calls; 20 a minute leaves room for browsing a few tokens.
const OVERVIEW_PER_MIN = 20;
async function ipGate(): Promise<UpstreamGate> {
  const ip = clientIp(new Request('http://local/', { headers: await headers() }));
  return () => rateLimitIp(getKV(), `overview:${ip}`, OVERVIEW_PER_MIN, 60).catch(() => false);
}

const usdOrDash = (v: number | null) => (v === null ? '—' : formatUsd(v));

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export async function TokenOverview({ mint, range }: { mint: string; range: ChartRange }) {
  await connection();
  const gate = await ipGate();
  const header = await overviewHeader(mint, undefined, undefined, gate).catch((e: unknown) => (e instanceof OverviewRateLimited ? ('limited' as const) : undefined));
  if (header === 'limited') {
    return (
      <Notice title="Too many token pages at once">
        Market data is paused for a minute for this connection. Reload shortly; the analysis below is not affected.
      </Notice>
    );
  }
  if (header === undefined) {
    return (
      <Notice tone="error" title="Market data is not available right now">
        CoinGecko did not answer. Reload in a minute; the analysis below can still run.
      </Notice>
    );
  }
  if (header === null) {
    return (
      <Notice title="No market data on CoinGecko">
        CoinGecko lists no pools for this token, so there is no price or chart. The analysis can still check its mint and freeze authority.
      </Notice>
    );
  }
  const p = header.pool;
  return (
    <section className="overview" aria-labelledby="overview-h">
      <div className="overview-head">
        <TokenIcon url={header.imageUrl} symbol={header.symbol ?? header.name} size={40} />
        <div className="min-w-0">
          <h2 id="overview-h" className="overview-name">
            {header.name ?? 'Unnamed token'}
            {header.symbol && header.symbol !== header.name && <span className="overview-symbol">{header.symbol}</span>}
          </h2>
          <p className="overview-price">
            <span className="sr-only">Price: </span>
            {header.priceUsd === null ? '—' : formatPrice(header.priceUsd)}
            {p?.change24h !== null && p?.change24h !== undefined && (
              <span className="overview-change">
                <Change v={p.change24h} /> <span className="text-muted">24h</span>
              </span>
            )}
          </p>
        </div>
      </div>

      <dl className="overview-stats">
        <Stat label="Liquidity">{usdOrDash(header.liquidityUsd)}</Stat>
        <Stat label="Volume 24h">{usdOrDash(header.volume24hUsd)}</Stat>
        <Stat label="Market cap">{usdOrDash(header.marketCapUsd)}</Stat>
        <Stat label="FDV">{usdOrDash(header.fdvUsd)}</Stat>
        <Stat label="Buys / sells 24h (top pool)">
          {p?.buys24h != null && p.sells24h != null ? `${formatNum(p.buys24h, 0)} / ${formatNum(p.sells24h, 0)}` : '—'}
        </Stat>
        <Stat label="Top pool age">{p?.createdAt ? formatAge(Date.parse(header.fetchedAt) - Date.parse(p.createdAt)) : '—'}</Stat>
      </dl>

      {p ? (
        <Suspense fallback={<div className="price-chart price-chart-loading" aria-busy="true"><p className="text-sm text-muted">Loading chart…</p></div>}>
          {/* the 24h figure is already in the header (CoinGecko's own); a second, candle-based 24h number would disagree */}
          <PriceChart mint={mint} pool={p.address} range={range} showChange={range !== '1d' || p.change24h === null} gate={gate} />
        </Suspense>
      ) : (
        <p className="text-sm text-muted">No pool to draw a chart from.</p>
      )}

      <p className="overview-foot">
        {p && (
          <>
            From the top pool, {p.name}
            {p.dexId ? ` on ${p.dexId}` : ''}
            {header.poolCount > 1 ? ` (${header.poolCount} pools)` : ''}.{' '}
          </>
        )}
        Updated <time dateTime={header.fetchedAt}>{utcLong(header.fetchedAt)}</time>. Data by{' '}
        <a href={COINGECKO_API_URL} className="underline underline-offset-2" target="_blank" rel="noopener noreferrer">
          CoinGecko API
        </a>
        . This is market data only; the analysis says what happened and sets the risk level.
      </p>
    </section>
  );
}

async function PriceChart({ mint, pool, range, showChange, gate }: { mint: string; pool: string; range: ChartRange; showChange: boolean; gate: UpstreamGate }) {
  const chart = await overviewChart(mint, pool, range, undefined, undefined, gate).catch(() => null);
  const g = chart ? chartGeometry(chart.candles) : null;
  const r = RANGES[range];
  const capId = `chart-cap-${range}`;
  return (
    <figure className="price-chart">
      <div className="price-chart-head">
        <nav aria-label="Chart range" className="price-chart-ranges">
          {(Object.keys(RANGES) as ChartRange[]).map((k) => (
            <Link key={k} href={`/token/${mint}?range=${k}`} scroll={false} aria-current={k === range ? 'page' : undefined} replace>
              {RANGES[k].label}
            </Link>
          ))}
        </nav>
        {g && showChange && (
          <p className="text-sm">
            <Change v={g.changePct} /> <span className="text-muted">over the chart ({r.label})</span>
          </p>
        )}
      </div>
      {!chart ? (
        <p className="price-chart-empty text-sm text-muted">The chart could not be loaded. Reload in a minute.</p>
      ) : !g ? (
        <p className="price-chart-empty text-sm text-muted">No trades in this range.</p>
      ) : (
        <>
          <svg viewBox={`0 0 ${g.box.width} ${g.box.height}`} role="img" aria-labelledby={capId} className="price-chart-svg">
            {g.ticks.map((t) => (
              <g key={t.y} className="price-chart-grid">
                <line x1={0} x2={g.box.width - g.box.axis} y1={t.y} y2={t.y} />
                <text x={g.box.width - g.box.axis + 8} y={t.y} dominantBaseline="middle">
                  {formatPrice(t.price)}
                </text>
              </g>
            ))}
            {g.bars.map((b) => {
              const c = b.candle;
              const cx = b.x + b.w / 2;
              return (
                <g key={c.t} className={b.up ? 'candle-up' : 'candle-down'}>
                  <title>{`${utcShort(new Date(c.t).toISOString())} UTC · O ${formatPrice(c.open)} H ${formatPrice(c.high)} L ${formatPrice(c.low)} C ${formatPrice(c.close)} · Vol ${formatUsd(c.volumeUsd)}`}</title>
                  {b.volHeight > 0 && <rect className="candle-vol" x={b.x} y={b.volTop} width={b.w} height={b.volHeight} />}
                  <line x1={cx} x2={cx} y1={b.wickTop} y2={b.wickBottom} />
                  <rect x={b.x} y={b.bodyTop} width={b.w} height={b.bodyHeight} />
                </g>
              );
            })}
          </svg>
          <figcaption id={capId} className="price-chart-cap">
            {r.unit} candles in USD, {utcShort(new Date(g.first.t).toISOString())} to {utcShort(new Date(g.last.t).toISOString())} UTC. Low{' '}
            {formatPrice(g.low)}, high {formatPrice(g.high)}, last {formatPrice(g.last.close)}.
          </figcaption>
        </>
      )}
    </figure>
  );
}
