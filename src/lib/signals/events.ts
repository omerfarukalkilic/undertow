import { pickTopPool } from '@/lib/coingecko/top-pool';
import type { PoolSnap, TokenSnapshot, TradeSnap } from '@/lib/collect';
import type { EvidenceId } from '@/lib/evidence';
import { formatDuration, formatNum, formatUsd, formatWindow, plural } from '@/lib/format';
import { sourceStatus } from './snapshot';
import type { Severity, Signal } from './types';

/*
 * Event detection (brief, Task 5). Pure function, no I/O. Window = 7 days back from `now`; data outside is ignored.
 * Liquidity reference for %-of-liquidity rules = reserveUsd of the main pool (pickTopPool; current value, no history exists).
 *   holder_drop / holder_spike  holdersHistory: change vs the point ~24h earlier, >=10% medium, >=25% high (one event per run)
 *   large_sell                  one sell trade >=2% of liquidity medium, >=10% high
 *   repeated_sells              same wallet, >=3 sells in a rolling 60 min and total >=5% of liquidity -> high (one event per cluster)
 *   volume_spike                hourly volume >=10x the 7d hourly median -> medium (one event per episode: spikes < 6h apart merge)
 *   pump_dump                   closes: >=+100% to a peak, then >=50% below the peak, all inside 72h -> high (one event per peak)
 *   liquidity_drop              derived (no reserve history): an hour whose price fell >=30% with a large_sell in it -> high ("suspected")
 *   dev_sell                    devTrades sells in window -> high; total >=10% of liquidity -> critical (one event, at the latest sell)
 *   new_pool_drain              liquidity_drop or pump_dump inside the first 72h of the main pool -> critical
 */

export type EventKind =
  | 'liquidity_drop'
  | 'holder_drop'
  | 'holder_spike'
  | 'large_sell'
  | 'repeated_sells'
  | 'volume_spike'
  | 'pump_dump'
  | 'new_pool_drain'
  | 'dev_sell';

export interface TimelineEvent {
  at: string; // ISO
  kind: EventKind;
  magnitude: number; // unit stated in summary
  summary: string;
  evidence: EvidenceId[];
  origin: 'code' | 'agent';
  // every number the summary prints, unrounded (code events only): becomes citable fields of the derived evidence
  details?: Record<string, number>;
  // this event's own rating (code events only; the event_<kind> signal carries the worst of its kind)
  severity?: Severity;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RANK: Record<Severity, number> = { none: 0, low: 1, medium: 2, high: 3, critical: 4 };
const SPIKE_GAP = 6 * HOUR;
// Timeline events kept per kind (worst first); the event_<kind> signal still counts all of them.
export const MAX_EVENTS_PER_KIND = 5;
export const KINDS = ['liquidity_drop', 'holder_drop', 'holder_spike', 'large_sell', 'repeated_sells', 'volume_spike', 'pump_dump', 'new_pool_drain', 'dev_sell'] as const satisfies readonly EventKind[];
const LABEL: Record<EventKind, string> = {
  liquidity_drop: 'liquidity drops',
  holder_drop: 'holder drops',
  holder_spike: 'holder spikes',
  large_sell: 'large sells',
  repeated_sells: 'repeated sells',
  volume_spike: 'volume spikes',
  pump_dump: 'pump and dumps',
  new_pool_drain: 'new pool drains',
  dev_sell: 'developer sells',
};

type Ev = { event: TimelineEvent; sev: Severity };
type Result = { status: Signal['status']; events: Ev[]; covered: string; evidence: EvidenceId[]; noneText?: string; span?: number; window?: number };

const num = formatNum;
const usd = formatUsd;
const clip = (s: string) => (s.length <= 140 ? s : `${s.slice(0, 137)}...`);
const short = (w: string) => (w.length > 10 ? `${w.slice(0, 4)}..${w.slice(-4)}` : w);
const uniq = (ids: EvidenceId[]) => [...new Set(ids)];
// trades window as a noun phrase after "in the" / "last": never "0 hours"
const tradeWindow = (ms: number) => (ms < 60_000 ? 'trades from a span under 1 minute' : `last ${formatDuration(ms)} of trades`);

// a duration the summary prints as minutes or hours: both unrounded forms, so either can be cited
const dur = (key: string, ms: number): Record<string, number> => ({ [`${key}Minutes`]: ms / 60_000, [`${key}Hours`]: ms / HOUR });

/**
 * A share of the pool's CURRENT liquidity (no reserve history exists). After a crash that reserve can be tiny, so a sale made
 * before it can be many times it; above 100% the text says "Nx the pool's current liquidity ($X)" instead of a 5-digit percent.
 */
function ofLiquidity(pct: number, liq: number, noun = 'pool liquidity'): string {
  return pct < 100 ? `${num(pct)}% of ${noun}` : `${num(pct / 100, 1)}x the pool's current liquidity (${usd(liq)})`;
}

function mkEvent(kind: EventKind, t: number, magnitude: number, summary: string, evidence: EvidenceId[], sev: Severity, details: Record<string, number>): Ev {
  return { sev, event: { at: new Date(t).toISOString(), kind, magnitude, summary: clip(summary), evidence: uniq(evidence), origin: 'code', details, severity: sev } };
}

export function detectEvents(s: TokenSnapshot, now: number = Date.now()): { events: TimelineEvent[]; signals: Signal[] } {
  const av = s.availability;
  const from = now - 7 * DAY;
  const inWin = (t: number) => t >= from && t <= now;
  const top: PoolSnap | undefined = pickTopPool(s.pools);
  const liq = top && top.reserveUsd > 0 ? top.reserveUsd : null;
  const poolEv = top ? [top.evidenceId] : [];
  const none = (status: Signal['status']): Result => ({ status, events: [], covered: '', evidence: [] });
  const res: Partial<Record<EventKind, Result>> = {};

  // --- trades (main pool, window-filtered)
  const tradeGate = sourceStatus(av, 'pools', 'trades');
  const trades: TradeSnap[] = (s.trades?.items ?? []).filter((t) => inWin(t.t)).sort((a, b) => a.t - b.t);
  const tradeOk = tradeGate === 'go' && !!s.trades && liq !== null;
  const tradeSpan = trades.length ? trades[trades.length - 1].t - trades[0].t : undefined;
  const tradeCovered = trades.length ? tradeWindow(tradeSpan ?? 0) : 'trades in the last 7 days (none found)';
  const tradeEv = [...(s.trades ? [s.trades.evidenceId] : []), ...poolEv];
  const tradeStatus: Signal['status'] = tradeOk ? 'ok' : tradeGate === 'go' ? 'unavailable' : tradeGate;
  const sells = trades.filter((t) => t.kind === 'sell' && t.volumeUsd !== null && t.volumeUsd > 0);

  // large_sell
  {
    const evs: Ev[] = [];
    if (tradeOk && liq !== null) {
      for (const t of sells) {
        const pct = ((t.volumeUsd ?? 0) / liq) * 100;
        if (pct < 2) continue;
        evs.push(mkEvent('large_sell', t.t, pct, `Single sell of ${usd(t.volumeUsd ?? 0)} by ${short(t.wallet)} = ${ofLiquidity(pct, liq)}`, tradeEv, pct >= 10 ? 'high' : 'medium', { usd: t.volumeUsd ?? 0, liquidityPct: pct }));
      }
    }
    res.large_sell = { status: tradeStatus, events: evs, covered: tradeCovered, evidence: tradeEv, span: tradeSpan };
  }

  // repeated_sells
  {
    const evs: Ev[] = [];
    if (tradeOk && liq !== null) {
      const byWallet = new Map<string, TradeSnap[]>();
      for (const t of sells) byWallet.set(t.wallet, [...(byWallet.get(t.wallet) ?? []), t]);
      for (const [wallet, list] of byWallet) {
        let i = 0;
        while (i < list.length) {
          let j = i;
          while (j + 1 < list.length && list[j + 1].t - list[i].t <= HOUR) j++;
          const group = list.slice(i, j + 1);
          const total = group.reduce((a, t) => a + (t.volumeUsd ?? 0), 0);
          if (group.length >= 3 && (total / liq) * 100 >= 5) {
            const pct = (total / liq) * 100;
            const span = group[group.length - 1].t - group[0].t;
            evs.push(mkEvent('repeated_sells', group[group.length - 1].t, pct, `${short(wallet)} made ${group.length} sells in ${formatDuration(span)} totaling ${usd(total)} = ${ofLiquidity(pct, liq, 'liquidity')}`, tradeEv, 'high', { sells: group.length, ...dur('duration', span), usd: total, liquidityPct: pct }));
            i = j + 1;
          } else i++;
        }
      }
    }
    res.repeated_sells = { status: tradeStatus, events: evs, covered: tradeCovered, evidence: tradeEv, span: tradeSpan };
  }

  // --- holders
  {
    const gate = sourceStatus(av, 'holdersHistory');
    const pts = (s.holdersHistory?.items ?? []).filter((p) => inWin(p.t)).sort((a, b) => a.t - b.t);
    const ev = s.holdersHistory ? [s.holdersHistory.evidenceId] : [];
    const span = pts.length >= 2 ? pts[pts.length - 1].t - pts[0].t : undefined;
    const covered = span !== undefined ? `holder counts over ${formatDuration(span)}` : '';
    const status: Signal['status'] = gate === 'go' && pts.length < 2 ? 'unavailable' : gate === 'go' ? 'ok' : gate;
    const drops: Ev[] = [];
    const spikes: Ev[] = [];
    if (status === 'ok') {
      // per point: change vs the latest point at least 23h earlier (and at most 36h), consecutive same-direction points form one run
      let run: { dir: 'drop' | 'spike'; best: { t: number; pct: number; from: number; to: number } } | null = null;
      const flush = () => {
        if (!run) return;
        const { best } = run;
        const abs = Math.abs(best.pct);
        const sev: Severity = abs >= 25 ? 'high' : 'medium';
        const word = run.dir === 'drop' ? 'fell' : 'rose';
        const e = mkEvent(run.dir === 'drop' ? 'holder_drop' : 'holder_spike', best.t, abs, `Holder count ${word} ${num(abs)}% in 24h (${num(best.from, 0)} to ${num(best.to, 0)})`, ev, sev, { pct: abs, from: best.from, to: best.to });
        (run.dir === 'drop' ? drops : spikes).push(e);
        run = null;
      };
      for (const p of pts) {
        const baseline = [...pts].reverse().find((q) => q.t <= p.t - 23 * HOUR && p.t - q.t <= 36 * HOUR);
        const pct = baseline && baseline.count > 0 ? ((p.count - baseline.count) / baseline.count) * 100 : 0;
        const dir = pct <= -10 ? 'drop' : pct >= 10 ? 'spike' : null;
        if (!dir || !baseline) {
          flush();
          continue;
        }
        if (run && run.dir !== dir) flush();
        const cand = { t: p.t, pct, from: baseline.count, to: p.count };
        if (!run) run = { dir, best: cand };
        else if (Math.abs(pct) > Math.abs(run.best.pct)) run.best = cand;
      }
      flush();
    }
    res.holder_drop = { status, events: drops, covered, evidence: ev, span };
    res.holder_spike = { status, events: spikes, covered, evidence: ev, span };
  }

  // --- hourly candles
  const candleGate = sourceStatus(av, 'ohlcv');
  const candles = (s.ohlcvHour?.items ?? []).filter((c) => inWin(c.t)).sort((a, b) => a.t - b.t);
  const candleEv = s.ohlcvHour ? [s.ohlcvHour.evidenceId] : [];
  const candleSpan = candles.length ? candles[candles.length - 1].t - candles[0].t + HOUR : undefined;
  const candleCovered = candleSpan !== undefined ? `hourly candles over ${formatDuration(candleSpan)}` : '';

  // volume_spike (an episode ends after 6 quiet hours, so one busy afternoon is one event, not one per burst)
  {
    const status: Signal['status'] = candleGate === 'go' && candles.length < 24 ? 'unavailable' : candleGate === 'go' ? 'ok' : candleGate;
    const evs: Ev[] = [];
    if (status === 'ok') {
      const vols = candles.map((c) => c.volumeUsd).sort((a, b) => a - b);
      const mid = Math.floor(vols.length / 2);
      const median = vols.length % 2 ? vols[mid] : (vols[mid - 1] + vols[mid]) / 2;
      if (median > 0) {
        let peak: { t: number; v: number } | null = null;
        let prevT = -Infinity;
        const flush = () => {
          if (!peak) return;
          const ratio = peak.v / median;
          evs.push(mkEvent('volume_spike', peak.t, ratio, `Hourly volume ${usd(peak.v)} is ${num(ratio)}x the 7d hourly median (${usd(median)})`, candleEv, 'medium', { hourlyUsd: peak.v, ratio, medianUsd: median }));
          peak = null;
        };
        for (const c of candles) {
          const spike = c.volumeUsd >= 10 * median;
          if (spike && c.t - prevT > SPIKE_GAP) flush();
          if (spike) {
            if (!peak || c.volumeUsd > peak.v) peak = { t: c.t, v: c.volumeUsd };
            prevT = c.t;
          }
        }
        flush();
      }
    }
    res.volume_spike = { status, events: evs, covered: candleCovered, evidence: candleEv, span: candleSpan };
  }

  // pump_dump
  {
    const status: Signal['status'] = candleGate === 'go' && candles.length < 2 ? 'unavailable' : candleGate === 'go' ? 'ok' : candleGate;
    const evs: Ev[] = [];
    if (status === 'ok') {
      let lastEnd = -Infinity;
      for (const p of candles) {
        if (p.t < lastEnd) continue;
        const before = candles.filter((c) => c.t >= p.t - 72 * HOUR && c.t <= p.t);
        const lo = before.reduce((m, c) => (c.close < m.close ? c : m), before[0]);
        if (lo.close <= 0 || p.close / lo.close - 1 < 1) continue;
        const after = candles.filter((c) => c.t > p.t && c.t <= lo.t + 72 * HOUR);
        if (!after.length) continue;
        const dn = after.reduce((m, c) => (c.close < m.close ? c : m), after[0]);
        const drop = (1 - dn.close / p.close) * 100;
        if (drop < 50) continue;
        // skip p when a higher close inside the same swing exists (the true peak is reported instead)
        if (after.some((c) => c.t < dn.t && c.close > p.close)) continue;
        const rise = (p.close / lo.close - 1) * 100;
        evs.push(mkEvent('pump_dump', p.t, drop, `Price rose ${num(rise, 0)}% to a peak, then fell ${num(drop, 0)}% from it; the rise and fall took ${formatDuration(dn.t - lo.t)}`, candleEv, 'high', { risePct: rise, dropPct: drop, ...dur('duration', dn.t - lo.t) }));
        lastEnd = dn.t;
      }
    }
    res.pump_dump = { status, events: evs, covered: candleCovered, evidence: candleEv, span: candleSpan };
  }

  // liquidity_drop (derived: price crash in an hour that also holds a large sell)
  {
    const gate = sourceStatus(av, 'ohlcv', 'trades', 'pools');
    const ok = gate === 'go' && !!s.ohlcvHour && !!s.trades && liq !== null;
    const status: Signal['status'] = ok ? 'ok' : gate === 'go' ? 'unavailable' : gate;
    const evs: Ev[] = [];
    if (ok) {
      const bigSells = res.large_sell?.events ?? [];
      for (const c of candles) {
        if (c.open <= 0) continue;
        const fall = (1 - c.close / c.open) * 100;
        if (fall < 30) continue;
        const hit = bigSells.find((b) => {
          const t = Date.parse(b.event.at);
          return t >= c.t && t < c.t + HOUR;
        });
        if (!hit) continue;
        evs.push(mkEvent('liquidity_drop', Date.parse(hit.event.at), fall, `Price fell ${num(fall, 0)}% in one hour with a sell of ${liq !== null ? ofLiquidity(hit.event.magnitude, liq, 'liquidity') : `${num(hit.event.magnitude)}% of liquidity`}: suspected liquidity pull`, [...candleEv, ...hit.event.evidence], 'high', { fallPct: fall, sellLiquidityPct: hit.event.magnitude }));
      }
    }
    let noneText: string | undefined;
    let span = candleCovered ? candleSpan : tradeSpan;
    if (ok && trades.length && candles.length) {
      // the detector needs a candle and a sell in the same hour: real coverage is the trade/candle overlap
      const lo = Math.max(trades[0].t, candles[0].t);
      const hi = Math.min(trades[trades.length - 1].t, candles[candles.length - 1].t + HOUR);
      noneText = hi > lo ? `No suspected liquidity pulls in hours with trade data (${formatWindow(hi - lo)})` : 'No suspected liquidity pulls: trades and hourly candles do not overlap in time';
      span = hi > lo ? hi - lo : undefined;
    }
    res.liquidity_drop = { status, events: evs, covered: candleCovered || tradeCovered, evidence: uniq([...candleEv, ...tradeEv]), noneText, span };
  }

  // dev_sell
  {
    const gate = sourceStatus(av, 'devTrades');
    const ok = gate === 'go' && !!s.devTrades && !!s.developer?.address;
    const status: Signal['status'] = ok ? 'ok' : gate === 'go' ? 'unavailable' : gate;
    const evs: Ev[] = [];
    const ev = [...(s.devTrades ? [s.devTrades.evidenceId] : [])];
    if (ok && s.devTrades) {
      const ds = s.devTrades.items.filter((t) => inWin(t.t) && t.kind === 'sell' && (t.volumeUsd ?? 0) > 0).sort((a, b) => a.t - b.t);
      if (ds.length) {
        const total = ds.reduce((a, t) => a + (t.volumeUsd ?? 0), 0);
        const pct = liq !== null ? (total / liq) * 100 : null;
        const sev: Severity = pct !== null && pct >= 10 ? 'critical' : 'high';
        const tail = pct !== null && liq !== null ? ` = ${ofLiquidity(pct, liq, 'liquidity')}` : '';
        evs.push(mkEvent('dev_sell', ds[ds.length - 1].t, total, `Developer wallet ${short(s.developer?.address ?? '')} sold ${usd(total)} in ${plural(ds.length, 'trade')}${tail}`, pct !== null ? [...ev, ...poolEv] : ev, sev, { usd: total, trades: ds.length, ...(pct !== null ? { liquidityPct: pct } : {}) }));
      }
    }
    res.dev_sell = { status, events: evs, covered: 'developer trades of the last 7 days', evidence: uniq([...ev, ...poolEv]) };
  }

  // new_pool_drain
  {
    const created = top?.poolCreatedAt ? Date.parse(top.poolCreatedAt) : NaN;
    const deps = [res.liquidity_drop, res.pump_dump];
    const live = deps.filter((d) => d?.status === 'ok');
    const gate = sourceStatus(av, 'pools');
    let status: Signal['status'];
    if (gate !== 'go') status = gate;
    else if (Number.isNaN(created) || live.length === 0) status = deps.every((d) => d?.status === 'not_checked') ? 'not_checked' : 'unavailable';
    else status = 'ok';
    const evs: Ev[] = [];
    if (status === 'ok') {
      const trig = live
        .flatMap((d) => d?.events ?? [])
        .filter((e) => {
          const t = Date.parse(e.event.at);
          return t >= created && t <= created + 72 * HOUR;
        })
        .sort((a, b) => Date.parse(a.event.at) - Date.parse(b.event.at))[0];
      if (trig) {
        const age = Date.parse(trig.event.at) - created;
        evs.push(mkEvent('new_pool_drain', Date.parse(trig.event.at), age / HOUR, `${trig.event.kind === 'pump_dump' ? 'Pump and dump' : 'Suspected liquidity pull'} ${formatDuration(age)} after the pool was created`, [...trig.event.evidence, ...poolEv], 'critical', dur('age', age)));
      }
    }
    const outside = !Number.isNaN(created) && created + 72 * HOUR < from;
    const noneText = outside ? 'Pool older than 7 days; its first 72 hours are outside the checked window' : 'No liquidity pull or pump and dump in the first 72 hours of the main trading pool';
    res.new_pool_drain = { status, events: evs, covered: '', evidence: poolEv, noneText, window: 72 * HOUR };
  }

  // --- assemble
  const all: Ev[] = [];
  const signals: Signal[] = KINDS.map((kind) => {
    const r = res[kind] ?? none('unavailable');
    const id = `event_${kind}` as const;
    if (r.status !== 'ok') {
      return {
        id,
        status: r.status,
        severity: 'none',
        value: null,
        summary: r.status === 'not_checked' ? `${LABEL[kind]}: not checked in quick mode` : `${LABEL[kind]}: data unavailable`,
        evidence: [],
      } satisfies Signal;
    }
    all.push(...[...r.events].sort((a, b) => RANK[b.sev] - RANK[a.sev] || b.event.magnitude - a.event.magnitude).slice(0, MAX_EVENTS_PER_KIND));
    if (r.events.length === 0) {
      // numbers of the "none" text: the checked span, or the fixed 72h window of new_pool_drain
      const details = r.span !== undefined ? dur('span', r.span) : r.window !== undefined ? { windowHours: r.window / HOUR } : undefined;
      return { id, status: 'ok', severity: 'none', value: 0, summary: clip(r.noneText ?? `No ${LABEL[kind]} in the ${r.covered}`), evidence: uniq(r.evidence).length ? uniq(r.evidence) : [], ...(details ? { details } : {}) } satisfies Signal;
    }
    const worst = [...r.events].sort((a, b) => RANK[b.sev] - RANK[a.sev] || b.event.magnitude - a.event.magnitude)[0];
    const prefix = r.events.length > 1 ? `${r.events.length} events, worst: ` : '';
    return {
      id,
      status: 'ok',
      severity: worst.sev,
      value: r.events.length,
      summary: clip(`${prefix}${worst.event.summary}`),
      evidence: uniq(r.events.flatMap((e) => e.event.evidence)),
      ...(worst.event.details ? { details: worst.event.details } : {}),
    } satisfies Signal;
  });

  const events = all.map((e) => e.event).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { events, signals };
}
