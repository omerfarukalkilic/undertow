import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Evidence } from '@/lib/evidence';
import { formatUsd, utcLong } from '@/lib/format';

const HOUR = 3_600_000;
type Sample = { t: number; volumeUsd: number };

function readHours(evidence: Evidence[], end: number): Sample[] {
  const value = evidence.find(e => e.source === 'coingecko:pool_ohlcv' && e.label.startsWith('Hourly OHLCV of top pool '))?.value;
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items)) return [];
  return value.items.filter((p): p is Sample => p && Number.isFinite(p.t) && Number.isFinite(p.volumeUsd) &&
    p.volumeUsd >= 0 && p.t <= end && p.t > end - 168 * HOUR).sort((a, b) => a.t - b.t);
}

/** An event pinned under the bars at its hour; clicking it opens the event in the side panel. */
export type ChartMark = { at: string; severity: string; label: string; active: boolean; onSelect: () => void };

export function VolumeLandscape({ evidence, generatedAt, archived, onPeak, marks = [] }: {
  evidence: Evidence[]; generatedAt: string; archived: boolean; onPeak?: () => void; marks?: ChartMark[];
}) {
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
  const hours = useMemo(() => readHours(evidence, end), [evidence, end]);
  const start = end - (range === '7D' ? 168 : 24) * HOUR;
  const shown = hours.filter(h => h.t > start);
  const active = hour ?? shown.length - 1;
  const day = (t: number) => new Date(t).toLocaleDateString('en-US', {month:'short',day:'2-digit',timeZone:'UTC'});
  const peak = Math.max(0, ...shown.map(h => h.volumeUsd));
  // a token younger than the window: the bars span the recorded hours only, and the header says so (no empty days)
  const fitted = shown.length > 0 && shown[0].t - start > 12 * HOUR;
  const viewStart = fitted ? shown[0].t - HOUR / 2 : start;
  const viewHours = (end - viewStart) / HOUR;
  const at = (t: number) => Math.min(99, Math.max(0, (t - viewStart) / (end - viewStart) * 100));
  const barW = Math.min(3, 72 / viewHours);
  // a mark sits under the centre of its hour's bar; marks of one hour stack sideways instead of covering each other
  const perHour = new Map<number, number>();
  const pins = marks.flatMap(m => {
    const t = Date.parse(m.at), hourT = Math.floor(t / HOUR) * HOUR;
    if (!(t >= viewStart && t <= end)) return [];
    const k = perHour.get(hourT) ?? 0; perHour.set(hourT, k + 1);
    return [{ ...m, left: at(hourT - HOUR / 2) + barW / 2, k }];
  });
  const ticks = fitted || range === '24H' ? 4 : 8;
  const stamp = (t: number) => { const s = utcLong(new Date(t).toISOString()); return viewHours > 72 ? day(t) : day(t) + ' ' + s.slice(11, 16); };
  return <section ref={ref} className="studio-chart" data-enter={enter} aria-label="Pool volume">
    <div className="chart-tools"><h2>Pool volume</h2><select aria-label="Volume time range" value={range} onChange={e=>{setRange(e.target.value);setHour(null);}}>
      <option>7D</option><option>24H</option></select>
      {fitted && !archived && <small>Recorded since {day(shown[0].t)} {utcLong(new Date(shown[0].t).toISOString()).slice(11, 16)} UTC · {shown.length} h</small>}{archived && <small>Archived example</small>}</div>
    {!shown.length ? <p className="chart-empty">Hourly volume unavailable for this period.</p> :
      archived && range === '7D' ? <><div key={"archive"+range} className="archive-wave" role="group" aria-label="Illustrated profile of the archived Jupiter volume spike">
        <button disabled={!onPeak} onClick={onPeak} aria-label="Inspect volume spike">{formatUsd(peak)}</button></div>
        <small className="chart-note">Illustration of the recorded volume. The peak figure comes from the hourly data; switch to 24H for the recorded bars.</small></> :
      <div key={"bars"+range} className="recorded-bars" data-range={range} role="group" aria-label="Hourly trade volume in USD">
        {shown.map((h,i)=>{const left=at(h.t-HOUR/2);
          return <button key={h.t} type="button" aria-pressed={i===active} onClick={()=>setHour(i)}
          aria-label={utcLong(new Date(h.t).toISOString())+' · '+formatUsd(h.volumeUsd)}
          style={{'--p':left/100,left:left+'%',width:barW+'%',height:Math.max(1,90*h.volumeUsd/(peak||1))+'%'} as CSSProperties}/>;})}
      </div>}
    {pins.length > 0 && !(archived && range === '7D') && <div key={"marks"+range} className="bar-marks" role="group" aria-label="Events at their hour">
      {pins.map((m, i) => <button key={i} type="button" data-sev={m.severity} aria-pressed={m.active} onClick={m.onSelect}
        aria-label={m.label} title={m.label} style={{'--p':m.left/100,left:`calc(${m.left}% + ${m.k * 9}px)`} as CSSProperties}/>)}
    </div>}
    <div key={"axis"+range} className="chart-axis">{Array.from({length:ticks},(_,i)=>{
      // labels sit at even steps across the bars' own span, so each one names the time under it
      const t = viewStart + i * (end - viewStart) / (ticks - 1);
      return <span key={i} style={{'--i':i} as CSSProperties}>{range==='24H'?utcLong(new Date(t).toISOString()).slice(11,16):stamp(t)} UTC</span>;
    })}</div>
    {shown[active] && <label className="hour-reader">
      {utcLong(new Date(shown[active].t).toISOString())} · {formatUsd(shown[active].volumeUsd)}
      <input aria-label="Inspect recorded hour" type="range" min="0" max={shown.length-1} value={active} onChange={e=>setHour(Number(e.target.value))}/></label>}
  </section>;
}
