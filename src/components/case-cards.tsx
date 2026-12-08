import Link from 'next/link';
import { LevelBadge } from '@/components/level-badge';
import type { CaseFile } from '@/fixtures/cases';
import { chartGeometry, type ChartBox } from '@/lib/chart';
import { formatNum, formatPrice, utcLong } from '@/lib/format';
import { maxDrop, reportCandles } from '@/lib/report-candles';

// the card's price line: the same geometry as the report chart, without axis or volume
const SPARK: ChartBox = { width: 320, height: 92, axis: 0, volumeShare: 0 };

/** Case file cards: real analyses archived with their data; the headline says only what the report's timeline shows. */
export function CaseCards({ cases, headingLevel = 'h3' }: { cases: readonly CaseFile[]; headingLevel?: 'h2' | 'h3' }) {
  const H = headingLevel;
  return (
    <ul className="case-cards">
      {cases.map(({ slug, headline, reference, result }) => {
        const candles = reportCandles(result.evidence, Date.parse(result.generatedAt));
        const g = chartGeometry(candles, SPARK);
        // a 99.8% fall must not round to a 100% one
        const drop = maxDrop(candles);
        return (
          <li key={slug} className={reference ? 'case-card case-card-reference' : 'case-card'} data-level={result.level.toLowerCase()}>
            {g && (
              // coloured by the drawn line (first close to last close), not by the launch candle's open
              <svg className="case-spark" viewBox={`0 0 ${SPARK.width} ${SPARK.height}`} preserveAspectRatio="none" aria-hidden="true"
                data-dir={g.last.close < g.first.close ? 'down' : 'up'}>
                <defs>
                  <linearGradient id={`spark-${slug}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" className="pv-stop" stopOpacity=".28" /><stop offset="1" className="pv-stop" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path d={g.area} fill={`url(#spark-${slug})`} />
                <path className="case-spark-line" d={g.line} pathLength={1} vectorEffect="non-scaling-stroke" />
              </svg>
            )}
            <div className="case-card-top">
              <span className="font-mono text-xs text-muted">{reference ? 'Reference' : 'Case file'}</span>
              <LevelBadge level={result.level} size="sm" />
            </div>
            <H className="case-card-title">
              <Link href={`/cases/${slug}`}>
                {result.name ?? result.symbol}
                <span className="text-muted"> · {result.symbol}</span>
              </Link>
            </H>
            <p className="case-card-headline">{headline}</p>
            {g && (
              <dl className="case-card-figs">
                <div><dt>Largest drop</dt><dd>{drop < 0 ? `−${-drop >= 99.5 ? formatNum(Math.floor(-drop * 10) / 10, 1) : formatNum(-drop, 0)}%` : '0%'}</dd></div>
                <div><dt>High close</dt><dd>{formatPrice(g.peak.price)}</dd></div>
                <div><dt>Recorded</dt><dd>{candles.length} h</dd></div>
              </dl>
            )}
            <p className="font-mono text-xs text-muted">
              Archived <time dateTime={result.generatedAt}>{utcLong(result.generatedAt)}</time>
            </p>
          </li>
        );
      })}
    </ul>
  );
}
