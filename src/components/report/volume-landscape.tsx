import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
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

function RecordedWave({ hours, start, end }: { hours: Sample[]; start: number; end: number }) {
  const id = useId();
  const max = Math.max(...hours.map(h => h.volumeUsd), 1);
  let path = '';
  hours.forEach((h, i) => {
    const x = 16 + 680 * (h.t - start) / (end - start);
    const y = 228 - 195 * Math.sqrt(h.volumeUsd / max);
    const gap = !i || h.t - hours[i - 1].t > 1.5 * HOUR;
    path += (gap ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1) + (gap ? 'h.1' : '');
  });
  return <svg viewBox="0 0 756 305" role="img" aria-label="Recorded hourly pool volume, square-root height scale">
    <defs><linearGradient id={id} x1="0" y1="1" x2="0" y2="0" gradientUnits="objectBoundingBox">
      <stop stopColor="#219bb1"/><stop offset=".64" stopColor="#86ece2"/><stop offset="1" stopColor="#edfb78"/>
    </linearGradient></defs>
    <g stroke="#29464d" fill="none">{Array.from({length:13},(_,i)=><path key={i} d={`M${16+680*i/12} 228l40 43`}/>)}
      {[0,1,2,3,4].map(i=><path key={i} d={`M${16+10*i} ${228+i*10.75}h680`}/>)}</g>
    {Array.from({length:44},(_,i)=><path key={i} className="wave-ridge" d={path} pathLength={1} style={{'--i':i} as CSSProperties}
      transform={`translate(${i*.93} ${i})`} fill="none" stroke={`url(#${id})`} opacity={.44+i/90} strokeWidth={i===43?1.8:.9}/>)}
  </svg>;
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
  const start = end - (range === '7D' ? 168 : 24) * HOUR;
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
      range==='24H' ? <div key={"bars"+range} className="recorded-bars" role="group" aria-label="Hourly trade volume in USD">
        {shown.map((h,i)=><button key={h.t} type="button" aria-pressed={i===active} onClick={()=>setHour(i)}
          aria-label={utcLong(new Date(h.t).toISOString())+' · '+formatUsd(h.volumeUsd)}
          style={{'--i':i,left:Math.min(96,Math.max(0,(h.t-start-HOUR/2)/(24*HOUR)*100))+'%',height:Math.max(1,90*h.volumeUsd/(peak||1))+'%'} as CSSProperties}/>)}
      </div> : <div key={"wave"+range} className="recorded-wave"><RecordedWave hours={shown} start={start} end={end}/></div>}
    <div key={"axis"+range} className="chart-axis">{Array.from({length:range==='7D'?7:4},(_,i)=>{
      const t = range==='7D' ? end-(6-i)*24*HOUR : start+i*8*HOUR;
      return <span key={i} style={{'--i':i} as CSSProperties}>{range==='7D'?day(t):utcLong(new Date(t).toISOString()).slice(11,16)} UTC</span>;
    })}</div>
    {range==='24H' && shown[active] && <label className="hour-reader">
      {utcLong(new Date(shown[active].t).toISOString())} · {formatUsd(shown[active].volumeUsd)}
      <input aria-label="Inspect recorded hour" type="range" min="0" max={shown.length-1} value={active} onChange={e=>setHour(Number(e.target.value))}/></label>}
  </section>;
}
