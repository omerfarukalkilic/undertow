'use client';

import { useMemo, useState } from 'react';
import { EvidenceTag } from '@/components/evidence-tag';
import { Address } from '@/components/address';
import type { Evidence } from '@/lib/evidence';
import { formatUsd, shortAddress, utcLong } from '@/lib/format';

const SLICES = 24;

interface Sale {
  time: number;
  wallet: string;
  pool: string;
  usd: number;
}

function readSales(record: Evidence): Sale[] {
  const value = record.value;
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items)) return [];
  // Existing reports carry the queried pool in the collector's evidence label.
  const pool = /^Trades of top pool (\S+) \(1d\)$/.exec(record.label)?.[1];
  if (!pool) return [];
  const sales: Sale[] = [];
  for (const item of value.items) {
    if (item?.kind === 'sell' && Number.isFinite(item.t) && typeof item.wallet === 'string' && Number.isFinite(item.volumeUsd) && item.volumeUsd > 0) {
      sales.push({ time: item.t, wallet: item.wallet, pool, usd: item.volumeUsd });
    }
  }
  return sales.sort((a, b) => a.time - b.time);
}

export function SaleActivity({ record, at }: { record: Evidence; at: string }) {
  const sales = useMemo(() => readSales(record), [record]);
  const [picked, setPicked] = useState<number | null>(null);
  const [choice, setChoice] = useState(0);
  if (!sales.length) return null;

  const first = sales[0].time;
  const last = sales[sales.length - 1].time;
  const bin = (time: number) => Math.min(SLICES - 1, Math.floor((time - first) / Math.max(1, last - first) * SLICES));
  const buckets: Sale[][] = Array.from({ length: SLICES }, () => []);
  for (const sale of sales) buckets[bin(sale.time)].push(sale);
  const totals = buckets.map(group => group.reduce((sum, sale) => sum + sale.usd, 0));
  const max = Math.max(...totals);
  const eventTime = Date.parse(at);
  const active = picked ?? (eventTime >= first && eventTime <= last ? bin(eventTime) : null);
  const group = active !== null ? buckets[active] : [];
  const sale = group[choice];
  const timeLabel = (time: number) => utcLong(new Date(time).toISOString());
  return (
    <div className="sale-activity">
      <div className="flex items-baseline justify-between gap-2"><h4 className="font-semibold">Recorded pool sells</h4><EvidenceTag id={record.id} /></div>
      <p className="text-xs text-muted">Bar height shows total USD sold in each time interval. Select a bar to inspect its trades.</p>
      <div className="sale-bars" role="group" aria-label="Recorded sell volume over time">
        {totals.map((total, i) => (
          <button key={i} type="button" disabled={!total} aria-pressed={active === i}
            aria-label={timeLabel(first + (last - first) * i / SLICES) + ' · ' + buckets[i].length + ' sells · ' + formatUsd(total)}
            onClick={() => { setPicked(i); setChoice(0); }}>
            <i style={{ height: total ? Math.max(3, total / max * 100) + '%' : 1 }} />
          </button>
        ))}
      </div>
      <div className="flex justify-between gap-2 font-mono text-xs text-muted"><span>{timeLabel(first)}</span><span>{timeLabel(last)}</span></div>
      {sale && <div className="sale-route" key={active}>
        <label className="text-xs text-muted">Recorded trade
          <select value={choice} onChange={e => setChoice(Number(e.target.value))} className="ml-2 max-w-full bg-background p-1 text-foreground">
            {group.map((trade, i) => <option value={i} key={i}>{i + 1} · {formatUsd(trade.usd)} · {shortAddress(trade.wallet)}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><span>Wallet <Address value={sale.wallet} label="selling wallet" /></span><span aria-label="sold into" className="text-accent">→</span><span>Pool <Address value={sale.pool} label="pool address" /></span></div>
      </div>}
    </div>
  );
}
