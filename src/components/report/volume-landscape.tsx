import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { chartGeometry, type ChartBox } from '@/lib/chart';
import type { Candle } from '@/lib/coingecko/schemas';
import type { Evidence } from '@/lib/evidence';
import { formatPrice, formatUsd, utcLong } from '@/lib/format';

/*
 * The report's market chart: the top pool's hourly candles from the report's own evidence, drawn like the token page's
 * price chart (same geometry, lib/chart) so the two read as one product. Price line over its area, a right-hand price
 * axis, volume bars under it coloured by the hour's direction, and the report's events pinned on the line at their hour.
 * Nothing here is fetched: a report shows the data it was written from.
 */

const HOUR = 3_600_000;
// taller volume share than the token page: in a report the volume is half the story
const BOX: ChartBox = { width: 1100, height: 400, axis: 96, volumeShare: 0.2 };
const AXIS_H = 26;

function readCandles(evidence: Evidence[], end: number): Candle[] {
  const value = evidence.find(e => e.source === 'coingecko:pool_ohlcv' && e.label.startsWith('Hourly OHLCV of top pool '))?.value;
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items)) return [];
  return (value.items as Array<Partial<Candle>>).filter((p): p is Candle => !!p && Number.isFinite(p.t) && p.t! <= end && p.t! > end - 168 * HOUR &&
    [p.open, p.high, p.low, p.close].every(v => Number.isFinite(v) && v! > 0) && Number.isFinite(p.volumeUsd) && p.volumeUsd! >= 0)
    .sort((a, b) => a.t - b.t);
}

/** An event pinned on the price line at its hour; clicking it opens the event in the side panel. */
export type ChartMark = { at: string; severity: string; label: string; active: boolean; onSelect: () => void };

const hhmm = (t: number) => utcLong(new Date(t).toISOString()).slice(11, 16);
const day = (t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: '2-digit', timeZone: 'UTC' });

export function VolumeLandscape({ evidence, generatedAt, archived, onPeak, marks = [] }: {
  evidence: Evidence[]; generatedAt: string; archived: boolean; onPeak?: () => void; marks?: ChartMark[];
}) {
  const id = useId();
  const [range, setRange] = useState('7D');
  const [hour, setHour] = useState<number | null>(null);
  // the chart builds itself once, when it first scrolls into view (CSS does the motion; reduced motion skips it)
  const ref = useRef<HTMLElement>(null);
  const [enter, setEnter] = useState<'wait' | 'play'>('wait');
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return setEnter('play');
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setEnter('play'); io.disconnect(); } }, { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const end = Date.parse(generatedAt);
  const all = useMemo(() => readCandles(evidence, end), [evidence, end]);
  const start = end - (range === '7D' ? 168 : 24) * HOUR;
  const shown = all.filter(c => c.t > start);
  const g = useMemo(() => chartGeometry(shown, BOX), [shown]);
  // the candles fill the plot from the first recorded hour: a token younger than the window gets no empty days, and the header says so
  const fitted = shown.length > 0 && shown[0].t - start > 12 * HOUR;
  const active = hour !== null && hour < shown.length ? hour : shown.length - 1;
  const plotW = BOX.width - BOX.axis;

  const view = g && (() => {
    const cx = (i: number) => g.bars[i].x + g.bars[i].w / 2;
    const closeY = (i: number) => { const b = g.bars[i]; return b.up ? b.bodyTop : b.bodyTop + b.bodyHeight; };
    const slot = g.bars.length > 1 ? g.bars[1].x - g.bars[0].x : g.bars[0].w;
    // each mark on the candle of its hour; marks of one hour sit side by side (its drop line stays on the hour)
    const perBar = new Map<number, number>();
    const pins = marks.flatMap(m => {
      const t = Date.parse(m.at);
      const i = shown.findIndex(c => t >= c.t && t < c.t + HOUR);
      if (i < 0) return [];
      const k = perBar.get(i) ?? 0; perBar.set(i, k + 1);
      return [{ ...m, hx: cx(i), x: cx(i) + k * 16, y: closeY(i), p: i / Math.max(1, shown.length - 1) }];
    });
    const n = shown.length;
    const tickIdx = [...new Set(Array.from({ length: Math.min(5, n) }, (_, i) => Math.round(i * (n - 1) / Math.max(1, Math.min(5, n) - 1))))];
    const span = (shown[n - 1].t - shown[0].t) / HOUR;
    const label = (t: number) => span > 24 ? `${day(t)} ${hhmm(t)}` : hhmm(t);
    return { cx, closeY, slot, pins, tickIdx, label };
  })();

  const pinKey = (e: KeyboardEvent, go: () => void) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } };
  const c = shown[active];

  return <section ref={ref} className="studio-chart" data-enter={enter} aria-label="Pool price and volume">
    <div className="chart-tools"><h2>Price &amp; volume</h2><select aria-label="Chart time range" value={range} onChange={e=>{setRange(e.target.value);setHour(null);}}>
      <option>7D</option><option>24H</option></select>
      {fitted && !archived && <small>Recorded since {day(shown[0].t)} {hhmm(shown[0].t)} UTC · {shown.length} h</small>}
      {archived && <small>Archived example</small>}</div>
    {!g || !view ? <p className="chart-empty">Hourly prices unavailable for this period.</p> :
      archived && range === '7D' ? <><div key={'archive'+range} className="archive-wave" role="group" aria-label="Illustrated profile of the archived Jupiter volume spike">
        <button disabled={!onPeak} onClick={onPeak} aria-label="Inspect volume spike">{formatUsd(Math.max(...shown.map(s=>s.volumeUsd)))}</button></div>
        <small className="chart-note">Illustration of the recorded volume. The peak figure comes from the hourly data; switch to 24H for the recorded candles.</small></> :
      <svg key={'chart'+range} className="pv-chart" viewBox={`0 0 ${BOX.width} ${BOX.height + AXIS_H}`} role="img" aria-labelledby={`${id}-cap`}
        data-dir={g.changePct < 0 ? 'down' : 'up'}>
        <defs>
          <linearGradient id={`${id}-area`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="pv-stop" stopOpacity=".26"/><stop offset="1" className="pv-stop" stopOpacity="0"/>
          </linearGradient>
          <filter id={`${id}-glow`} x="-5%" y="-20%" width="110%" height="140%"><feGaussianBlur stdDeviation="5"/></filter>
        </defs>
        {g.ticks.map(t => <g key={t.y} className="pv-grid">
          <line x1={0} x2={plotW} y1={t.y} y2={t.y}/>
          {/* the last-price pill wins where they would overlap */}
          {Math.abs(t.y - g.end.y) > 16 && <text x={plotW + 8} y={t.y} dominantBaseline="middle">{formatPrice(t.price)}</text>}</g>)}
        <line className="pv-floor" x1={0} x2={plotW} y1={BOX.height} y2={BOX.height}/>
        {g.bars.map((b, i) => <rect key={b.candle.t} className="pv-vol" data-up={b.up} aria-hidden="true" data-on={i === active || undefined}
          x={b.x} y={b.volTop} width={b.w} height={Math.max(.5, b.volHeight)} rx={Math.min(2, b.w / 3)}
          style={{ '--p': i / Math.max(1, g.bars.length - 1) } as CSSProperties}/>)}
        <path className="pv-area" d={g.area} fill={`url(#${id}-area)`}/>
        <path className="pv-glow" d={g.line} filter={`url(#${id}-glow)`} pathLength={1}/>
        <path className="pv-line" d={g.line} pathLength={1}/>
        <line className="pv-cursor" x1={view.cx(active)} x2={view.cx(active)} y1={0} y2={BOX.height}/>
        {g.bars.map((b, i) => { const k = b.candle; return <g key={k.t} className="pv-hover" onClick={() => setHour(i)}>
          <title>{`${utcLong(new Date(k.t).toISOString())} · O ${formatPrice(k.open)} H ${formatPrice(k.high)} L ${formatPrice(k.low)} C ${formatPrice(k.close)} · Vol ${formatUsd(k.volumeUsd)}`}</title>
          <rect x={view.cx(i) - view.slot / 2} y={0} width={view.slot} height={BOX.height}/>
          <line x1={view.cx(i)} x2={view.cx(i)} y1={0} y2={BOX.height}/></g>; })}
        {g.peak.x !== g.end.x && <g className="pv-peak">
          <circle cx={g.peak.x} cy={g.peak.y} r="4"/>
          <text x={g.peak.x + (g.peak.x > plotW * 0.75 ? -14 : 14 + 16 * ((view.pins.filter(p => p.hx === g.peak.x).length) || 0))} y={g.peak.y + 4}
            textAnchor={g.peak.x > plotW * 0.75 ? 'end' : 'start'}>High close {formatPrice(g.peak.price)}</text></g>}
        {view.pins.map((m, i) => <g key={i} className="pv-pin" data-sev={m.severity} role="button" tabIndex={0} aria-label={m.label} aria-pressed={m.active}
          onClick={m.onSelect} onKeyDown={e => pinKey(e, m.onSelect)} style={{ '--p': m.p } as CSSProperties}>
          <title>{m.label}</title>
          <line x1={m.hx} x2={m.hx} y1={m.y} y2={BOX.height}/>
          <circle className="pv-pin-hit" cx={m.x} cy={m.y} r="11"/>
          <circle className="pv-pin-ring" cx={m.x} cy={m.y} r="8.5"/>
          <circle className="pv-pin-dot" cx={m.x} cy={m.y} r="5"/></g>)}
        <circle className="pv-end-ring" cx={g.end.x} cy={g.end.y} r="9"/>
        <circle className="pv-end" cx={g.end.x} cy={g.end.y} r="4.5"/>
        <g className="pv-last"><rect x={plotW + 2} y={g.end.y - 11} width={BOX.axis - 4} height={22} rx="5"/>
          <text x={plotW + 8} y={g.end.y} dominantBaseline="middle">{formatPrice(g.end.price)}</text></g>
        {view.tickIdx.map((i, k) => <text key={i} className="pv-time" x={view.cx(i)} y={BOX.height + 18}
          textAnchor={k === 0 ? 'start' : k === view.tickIdx.length - 1 ? 'end' : 'middle'} style={{ '--i': k } as CSSProperties}>{view.label(shown[i].t)}</text>)}
      </svg>}
    {g && c && !(archived && range === '7D') && <label className="hour-reader">
      <span>{utcLong(new Date(c.t).toISOString())} · <b>C {formatPrice(c.close)}</b> · O {formatPrice(c.open)} H {formatPrice(c.high)} L {formatPrice(c.low)} · Vol {formatUsd(c.volumeUsd)}</span>
      <input aria-label="Inspect recorded hour" type="range" min="0" max={shown.length-1} value={active} onChange={e=>setHour(Number(e.target.value))}/></label>}
    {g && <p id={`${id}-cap`} className="sr-only">Hourly closes of the top pool in USD, {utcLong(new Date(g.first.t).toISOString())} to {utcLong(new Date(g.last.t).toISOString())}.
      Low {formatPrice(g.low)}, high {formatPrice(g.high)}, last {formatPrice(g.last.close)}. {marks.length} events are marked on the line.</p>}
  </section>;
}
