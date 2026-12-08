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

export function VolumeLandscape({ evidence, generatedAt, archived, onPeak }: {
  evidence: Evidence[]; generatedAt: string; archived: boolean; onPeak?: () => void;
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
  const span = range === '7D' ? 168 : 24;
  const start = end - span * HOUR;
  const shown = hours.filter(h => h.t > start);
  const active = hour ?? shown.length - 1;
  const day = (t: number) => new Date(t).toLocaleDateString('en-US', {month:'short',day:'2-digit',timeZone:'UTC'});
  const peak = Math.max(0, ...shown.map(h => h.volumeUsd));
  return <section ref={ref} className="studio-chart" data-enter={enter} aria-label="Pool volume">
    <div className="chart-tools"><h2>Pool volume</h2><select aria-label="Volume time range" value={range} onChange={e=>{setRange(e.target.value);setHour(null);}}>
      <option>7D</option><option>24H</option></select>{archived && <small>Archived example</small>}</div>
    {!shown.length ? <p className="chart-empty">Hourly volume unavailable for this period.</p> :
      archived && range === '7D' ? <><div key={"archive"+range} className="archive-wave" role="group" aria-label="Illustrated profile of the archived Jupiter volume spike">
        <button disabled={!onPeak} onClick={onPeak} aria-label="Inspect volume spike">{formatUsd(peak)}</button></div>
        <small className="chart-note">Illustration of the recorded volume. The peak figure comes from the hourly data; switch to 24H for the recorded bars.</small></> :
      <div key={"bars"+range} className="recorded-bars" data-range={range} role="group" aria-label="Hourly trade volume in USD">
        {shown[0].t - start > 12 * HOUR && <p className="bars-gap" style={{width:Math.min(100,(shown[0].t - start - HOUR / 2) / (span * HOUR) * 100)+'%'}}>
          No hourly volume recorded before {utcLong(new Date(shown[0].t).toISOString())}</p>}
        {shown.map((h,i)=>{const left=Math.min(99,Math.max(0,(h.t-start-HOUR/2)/(span*HOUR)*100));
          return <button key={h.t} type="button" aria-pressed={i===active} onClick={()=>setHour(i)}
          aria-label={utcLong(new Date(h.t).toISOString())+' · '+formatUsd(h.volumeUsd)}
          style={{'--p':left/100,left:left+'%',height:Math.max(1,90*h.volumeUsd/(peak||1))+'%'} as CSSProperties}/>;})}
      </div>}
    <div key={"axis"+range} className="chart-axis">{Array.from({length:range==='7D'?8:4},(_,i)=>{
      // labels sit at even steps across the bars' own span, so each one names the time under it
      const t = start + i * (range==='7D' ? 24 : 8) * HOUR;
      return <span key={i} style={{'--i':i} as CSSProperties}>{range==='7D'?day(t):utcLong(new Date(t).toISOString()).slice(11,16)} UTC</span>;
    })}</div>
    {shown[active] && <label className="hour-reader">
      {utcLong(new Date(shown[active].t).toISOString())} · {formatUsd(shown[active].volumeUsd)}
      <input aria-label="Inspect recorded hour" type="range" min="0" max={shown.length-1} value={active} onChange={e=>setHour(Number(e.target.value))}/></label>}
  </section>;
}
