'use client';

import { useEffect, useRef, useState } from 'react';
import { ProseWithEvidence } from '@/components/report/prose';
import { VolumeLandscape, type ChartMark } from './volume-landscape';
import { SaleActivity } from './sale-activity';
import type { Evidence } from '@/lib/evidence';
import { inlineEvidenceIds } from '@/lib/evidence-refs';
import { evidenceJson, formatNum, formatUsd, utcLong, utcShort } from '@/lib/format';
import { EVENT_LABEL, SEVERITY_LABEL } from '@/lib/labels';
import { eventSeverity, featuredEvent } from '@/lib/signals/event-rank';
import type { TimelineEvent } from '@/lib/signals/events';
import type { Signal } from '@/lib/signals/types';

export const EVENT_TITLE = { ...EVENT_LABEL, large_sell: 'Large sell', volume_spike: 'Volume spike', holder_drop: 'Holder drop', holder_spike: 'Holder spike' };
const titles = EVENT_TITLE;

/** Window event that selects a timeline event (the "since you last looked" card links to its events this way). */
export const SELECT_EVENT = 'timeline:select';
export type SelectEventDetail = { at: string; kind: TimelineEvent['kind'] };

function RecordDetail({ source, at }: { source: Evidence; at: string }) {
  const value = source.value;
  const items = value && typeof value === 'object' && 'items' in value && Array.isArray(value.items) ? value.items : [];
  const matches = items.filter(item => item?.t === Date.parse(at));
  const raw = evidenceJson(matches.length ? matches : value);
  return <section className="record-detail"><h3>{source.id} / {source.label}</h3>
    <dl><div><dt>Source</dt><dd>{source.source}</dd></div><div><dt>Collected</dt><dd>{utcLong(source.fetchedAt)}</dd></div></dl>
    <details><summary>{matches.length ? 'View records at event time' : 'View source record'}</summary><pre>{raw.text}</pre>
      {raw.truncated && <small>Showing the first {raw.text.length} characters.</small>}</details></section>;
}

export function Timeline({ events, signals, evidence, generatedAt, archived }: {
  archived: boolean; generatedAt: string; events: TimelineEvent[]; signals: Signal[]; evidence: Evidence[];
}) {
  const [selected, select] = useState<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const severity = (e: TimelineEvent) => eventSeverity(e, signals);
  const featured = featuredEvent(events, signals);
  const index = selected !== null && selected < events.length ? selected : featured;
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<SelectEventDetail>).detail;
      const i = events.findIndex((x) => x.at === d.at && x.kind === d.kind && x.origin === 'code');
      if (i >= 0) select(i);
    };
    window.addEventListener(SELECT_EVENT, on);
    return () => window.removeEventListener(SELECT_EVENT, on);
  }, [events]);
  const event = events[index];
  const spike = events.findIndex(e=>e.kind==='volume_spike');
  const marks: ChartMark[] = events.map((e, i) => ({ at: e.at, severity: e.origin === 'agent' ? 'none' : severity(e), active: i === index,
    label: `${titles[e.kind]} · ${utcLong(e.at)}`, onSelect: () => select(i) }));
  const chart = <VolumeLandscape evidence={evidence} generatedAt={generatedAt} archived={archived} marks={marks} onPeak={spike>=0?()=>select(spike):undefined}/>;
  if (!event) {
    const missing = signals.filter(s => s.id.startsWith('event_') && s.status !== 'ok').length;
    return <div className="studio-grid"><div>{chart}</div><aside className="studio-paper"><h3>No detected events</h3>
      <p>No events were detected in the seven days of data checked.</p>{missing>0 && <p>{missing} event checks could not run. See Signals below.</p>}</aside></div>;
  }
  const ids = new Set([...event.evidence, ...inlineEvidenceIds(event.summary)]);
  const sources = evidence.filter(e => ids.has(e.id));
  const trades = sources.find(e => e.source === 'coingecko:pool_trades' && e.label.startsWith('Trades of top pool '));
  const isVolume = event.kind==='volume_spike' && event.origin==='code';
  const saleUsd = event.details?.usd ?? (archived && event.kind==='large_sell' ? event.magnitude : undefined);
  const metric = isVolume ? formatNum(event.magnitude)+'×' : saleUsd!==undefined ? formatUsd(saleUsd) : null;
  const inspector = <>
    <span className="paper-kicker">◆　Selected event</span>
    <div key={index} className="incident-caption" aria-live="polite"><h3>{titles[event.kind]}</h3>
      <time dateTime={event.at}>{utcLong(event.at)}</time>
      {metric && <div className="event-metric"><strong>{metric}</strong><span>{isVolume?'the 7-day hourly median':'in recorded sales'}</span></div>}
      {isVolume && event.details?.hourlyUsd !== undefined && event.details?.medianUsd !== undefined ?
        <dl><div><dt>Hourly volume</dt><dd>{formatUsd(event.details.hourlyUsd)}</dd></div><div><dt>Median hour</dt><dd>{formatUsd(event.details.medianUsd)}</dd></div></dl> :
        <p><ProseWithEvidence text={event.summary} evidenceIds={new Set(evidence.map(e=>e.id))}/></p>}
    </div>
  </>;
  return <div className="studio-grid"><div className="studio-left">{chart}
    <section className="event-list"><h2>Event timeline</h2><ol>{events.map((e,i)=><li key={i}><button type="button" aria-pressed={index===i} onClick={()=>select(i)}>
      <i data-sev={severity(e)}/><time dateTime={e.at}>{utcShort(e.at)}</time><span className="event-what"><b>{titles[e.kind]}</b><span>{e.summary}</span></span><small>{e.evidence[0]}</small></button></li>)}</ol></section>
    </div>
    <aside className="studio-paper" data-sev={event.origin==='agent'?'none':severity(event)}>{inspector}
      {sources.length>0 && <button type="button" className="paper-action" onClick={()=>dialog.current?.showModal()}>Inspect evidence ↗</button>}
      <small className="paper-origin">{event.origin==='agent'?'Found by agent · Unrated':'Rule detected · '+SEVERITY_LABEL[severity(event)]}</small>
    </aside>
    <dialog className="studio-evidence" ref={dialog} aria-label="Evidence record"><div className="studio-grid">
      <section className="record-stack"><form method="dialog"><button>← Back to investigation</button></form>
        <h2>Evidence record</h2>{sources.map(source=><RecordDetail key={source.id} source={source} at={event.at}/>)}
        {trades && <SaleActivity record={trades} at={event.at}/>}
      </section><aside className="studio-paper">{inspector}</aside></div></dialog>

  </div>;
}
