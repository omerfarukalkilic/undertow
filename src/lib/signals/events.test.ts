import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PoolSnap, TokenSnapshot, TradeSnap } from '@/lib/collect';
import { detectEvents } from './events';
import { buildJupSnapshot } from './test-helpers';

const NOW = Date.parse('2026-06-01T00:00:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const periods = { m5: null, m15: null, m30: null, h1: null, h6: null, h24: null };
const LIQ = 1_000_000;

const pool = (over: Partial<PoolSnap> = {}): PoolSnap => ({
  address: 'P1', name: 'TKN / SOL', poolCreatedAt: new Date(NOW - 100 * DAY).toISOString(), reserveUsd: LIQ,
  fdvUsd: null, marketCapUsd: null, priceChange: periods, volumeUsd: periods, tx24h: null,
  baseTokenId: null, quoteTokenId: null, dexId: null, evidenceId: 'E1', ...over,
});
const trade = (t: number, kind: 'buy' | 'sell', volumeUsd: number, wallet = 'W1'): TradeSnap =>
  ({ t, txHash: `tx${t}${wallet}`, wallet, kind, fromToken: 'a', toToken: 'b', fromAmount: 1, toAmount: 1, priceFromUsd: null, priceToUsd: null, volumeUsd, isAnomalous: false, poolAddress: 'P1', poolDex: null });
const candle = (t: number, c: number, v = 100) => ({ t, open: c, high: c, low: c, close: c, volumeUsd: v });

function base(over: Partial<TokenSnapshot> = {}): TokenSnapshot {
  return {
    mint: 'M', name: 'Tkn', symbol: 'TKN', pools: [pool()],
    availability: { pools: 'ok', info: 'ok', topHolders: 'ok', holdersHistory: 'skipped', trades: 'skipped', ohlcv: 'skipped', mintInfo: 'ok', poolDetails: 'ok', devTrades: 'skipped' },
    ...over,
  };
}
const withTrades = (items: TradeSnap[], extra: Partial<TokenSnapshot> = {}) =>
  base({ trades: { items, evidenceId: 'E20' }, ...extra, availability: { ...base().availability, trades: 'ok' } });
const sig = (r: ReturnType<typeof detectEvents>, id: string) => r.signals.find((x) => x.id === id)!;

describe('detectEvents', () => {
  it('holders 1000→700 in 24h → holder_drop high', () => {
    const s = base({
      holdersHistory: { items: [{ t: NOW - 25 * HOUR, count: 1000 }, { t: NOW - 12 * HOUR, count: 900 }, { t: NOW - HOUR, count: 700 }], evidenceId: 'E21' },
      availability: { ...base().availability, holdersHistory: 'ok' },
    });
    const r = detectEvents(s, NOW);
    expect(sig(r, 'event_holder_drop')).toMatchObject({ status: 'ok', severity: 'high', value: 1 });
    expect(r.events.find((e) => e.kind === 'holder_drop')?.magnitude).toBeCloseTo(30, 0);
    expect(sig(r, 'event_holder_spike').severity).toBe('none');
  });

  it('one sell = 12% of liquidity → large_sell high', () => {
    const r = detectEvents(withTrades([trade(NOW - HOUR, 'sell', 120_000), trade(NOW - 2 * HOUR, 'buy', 500_000)]), NOW);
    expect(sig(r, 'event_large_sell')).toMatchObject({ status: 'ok', severity: 'high', value: 1 });
    expect(r.events.filter((e) => e.kind === 'large_sell')).toHaveLength(1);
  });

  it('each large sell carries its own severity; the signal carries the worst', () => {
    const r = detectEvents(withTrades([trade(NOW - HOUR, 'sell', 30_000, 'W2'), trade(NOW - 5 * HOUR, 'sell', 120_000)]), NOW);
    const sells = r.events.filter((e) => e.kind === 'large_sell');
    expect(sells.map((e) => [e.magnitude, e.severity])).toEqual(expect.arrayContaining([[3, 'medium'], [12, 'high']]));
    expect(sig(r, 'event_large_sell').severity).toBe('high');
  });

  it('same wallet 3 sells in 40min totaling 6% → repeated_sells high', () => {
    const t0 = NOW - 5 * HOUR;
    const r = detectEvents(withTrades([trade(t0, 'sell', 21_000), trade(t0 + 20 * 60_000, 'sell', 21_000), trade(t0 + 40 * 60_000, 'sell', 21_000)]), NOW);
    expect(sig(r, 'event_repeated_sells')).toMatchObject({ severity: 'high', value: 1 });
    expect(sig(r, 'event_large_sell').severity).toBe('medium'); // each is 2.1%, both fire
  });

  it('+150% then −60% within 72h → pump_dump high', () => {
    const t0 = NOW - 5 * DAY;
    const closes = [1, 1, 1.5, 2.5, 2.5, 1.4, 1, 1];
    const s = base({ ohlcvHour: { items: closes.map((c, i) => candle(t0 + i * HOUR, c)).reverse(), evidenceId: 'E22' }, availability: { ...base().availability, ohlcv: 'ok' } });
    const r = detectEvents(s, NOW);
    expect(sig(r, 'event_pump_dump')).toMatchObject({ severity: 'high', value: 1 });
    // the duration runs from the low before the rise to the bottom, and the text says so (not 'fell within N from the peak')
    expect(r.events.find((e) => e.kind === 'pump_dump')!.summary).toMatch(/^Price rose 150% to a peak, then fell 60% from it; the rise and fall took 6 ?h/);
  });

  it('event summaries use the shared USD formatter (M1)', () => {
    const r = detectEvents(withTrades([trade(NOW - HOUR, 'sell', 120_000), trade(NOW - 2 * HOUR, 'buy', 500_000)]), NOW);
    expect(r.events.find((e) => e.kind === 'large_sell')!.summary).toBe('Single sell of $120K by W1 = 12% of pool liquidity');
  });

  it('a sale larger than the current liquidity is said as a multiple, not a 5-digit percent', () => {
    const r = detectEvents(withTrades([trade(NOW - HOUR, 'sell', 2_500_000), trade(NOW - 2 * HOUR, 'buy', 500_000)]), NOW);
    const text = r.events.find((e) => e.kind === 'large_sell')!.summary;
    expect(text).toMatch(/^Single sell of \$2\.5M by W1 = 2\.5x the pool's current liquidity \(\$1(\.0+)?M\)$/);
    const dev = base({
      developer: { address: 'DEV', holdingPct: 1 },
      devTrades: { items: [trade(NOW - DAY, 'sell', 3_000_000, 'DEV')], evidenceId: 'E23' },
      availability: { ...base().availability, devTrades: 'ok' },
    });
    expect(detectEvents(dev, NOW).events.find((e) => e.kind === 'dev_sell')!.summary).toContain("= 3x the pool's current liquidity");
  });

  it('a zero-length trades window does not say "0 hours"', () => {
    const r = detectEvents(withTrades([trade(NOW - HOUR, 'sell', 100), trade(NOW - HOUR, 'buy', 100)]), NOW);
    const text = sig(r, 'event_large_sell').summary;
    expect(text).not.toContain('0 hours');
    expect(text).toContain('in the trades from a span under 1 minute');
  });

  it('events sorted ascending and each has evidence', () => {
    const t0 = NOW - 5 * HOUR;
    const s = withTrades([trade(t0 + 3 * HOUR, 'sell', 150_000), trade(t0, 'sell', 30_000, 'W2'), trade(t0 + HOUR, 'sell', 120_000, 'W3')], {
      holdersHistory: { items: [{ t: NOW - 25 * HOUR, count: 1000 }, { t: NOW - HOUR, count: 700 }], evidenceId: 'E21' },
    });
    s.availability.holdersHistory = 'ok';
    const r = detectEvents(s, NOW);
    expect(r.events.length).toBeGreaterThanOrEqual(4);
    const ats = r.events.map((e) => Date.parse(e.at));
    expect([...ats].sort((a, b) => a - b)).toEqual(ats);
    for (const e of r.events) {
      expect(e.evidence.length).toBeGreaterThanOrEqual(1);
      expect(e.origin).toBe('code');
      expect(e.summary.length).toBeLessThanOrEqual(140);
    }
  });

  it("missing trades (availability 'plan') → trade-based signals status 'unavailable', no events", () => {
    const s = base({ availability: { ...base().availability, trades: 'plan' } });
    const r = detectEvents(s, NOW);
    for (const id of ['event_large_sell', 'event_repeated_sells']) expect(sig(r, id)).toMatchObject({ status: 'unavailable', severity: 'none' });
    expect(r.events).toHaveLength(0);
    expect(r.signals).toHaveLength(9);
  });

  it('skipped sources → not_checked; clean trades → ok with stated window', () => {
    const r0 = detectEvents(base(), NOW);
    expect(sig(r0, 'event_large_sell').status).toBe('not_checked');
    const r = detectEvents(withTrades([trade(NOW - 9 * HOUR, 'sell', 100), trade(NOW - HOUR, 'buy', 100)]), NOW);
    expect(sig(r, 'event_large_sell')).toMatchObject({ status: 'ok', severity: 'none', value: 0 });
    expect(sig(r, 'event_large_sell').summary).toContain('8 hours');
  });

  it('dev_sell: high, critical when >= 10% of liquidity; unavailable without developer', () => {
    const mk = (usd: number) => base({
      developer: { address: 'DEV', holdingPct: 1 },
      devTrades: { items: [trade(NOW - 2 * DAY, 'sell', usd, 'DEV'), trade(NOW - DAY, 'sell', usd, 'DEV')], evidenceId: 'E23' },
      availability: { ...base().availability, devTrades: 'ok' },
    });
    expect(sig(detectEvents(mk(10_000), NOW), 'event_dev_sell').severity).toBe('high');
    const crit = detectEvents(mk(60_000), NOW);
    expect(sig(crit, 'event_dev_sell').severity).toBe('critical');
    expect(crit.events.filter((e) => e.kind === 'dev_sell')).toHaveLength(1);
    const noDev = mk(1);
    delete noDev.developer;
    expect(sig(detectEvents(noDev, NOW), 'event_dev_sell').status).toBe('unavailable');
  });

  it('liquidity_drop is suspected: price -35% in an hour with a large sell; new pool → new_pool_drain critical', () => {
    const t0 = NOW - 2 * DAY;
    const s = withTrades([trade(t0 + 5 * HOUR + 600_000, 'sell', 50_000)], {
      pools: [pool({ poolCreatedAt: new Date(t0 - 10 * HOUR).toISOString() })],
      ohlcvHour: { items: [candle(t0 + 4 * HOUR, 1), { t: t0 + 5 * HOUR, open: 1, high: 1, low: 0.6, close: 0.65, volumeUsd: 100 }].reverse(), evidenceId: 'E22' },
    });
    s.availability.ohlcv = 'ok';
    const r = detectEvents(s, NOW);
    const ld = r.events.find((e) => e.kind === 'liquidity_drop')!;
    expect(ld.summary).toContain('suspected');
    expect(sig(r, 'event_liquidity_drop').severity).toBe('high');
    expect(sig(r, 'event_new_pool_drain').severity).toBe('critical');
  });

  it('volume_spike: one event per contiguous run', () => {
    const t0 = NOW - 3 * DAY;
    const items = Array.from({ length: 48 }, (_, i) => candle(t0 + i * HOUR, 1, i === 20 || i === 21 ? 5000 : 100)).reverse();
    const s = base({ ohlcvHour: { items, evidenceId: 'E22' }, availability: { ...base().availability, ohlcv: 'ok' } });
    const r = detectEvents(s, NOW);
    expect(sig(r, 'event_volume_spike')).toMatchObject({ severity: 'medium', value: 1 });
  });

  it('volume_spike: bursts under 6h apart are one episode (its peak); 6h+ apart are two', () => {
    const t0 = NOW - 3 * DAY;
    const at = (spikes: Record<number, number>) => {
      const items = Array.from({ length: 60 }, (_, i) => candle(t0 + i * HOUR, 1, spikes[i] ?? 100)).reverse();
      return detectEvents(base({ ohlcvHour: { items, evidenceId: 'E22' }, availability: { ...base().availability, ohlcv: 'ok' } }), NOW);
    };
    const one = at({ 20: 5000, 23: 9000, 25: 4000 });
    expect(one.events.filter((e) => e.kind === 'volume_spike').map((e) => e.details?.hourlyUsd)).toEqual([9000]);
    const two = at({ 20: 5000, 27: 9000 });
    expect(two.events.filter((e) => e.kind === 'volume_spike')).toHaveLength(2);
  });

  it('the timeline keeps the 5 worst events of a kind; the signal counts all of them', () => {
    const sells = [3, 12, 4, 2.5, 11, 5, 2.2, 6].map((pct, i) => trade(NOW - (i + 1) * HOUR, 'sell', pct * 10_000, `W${i}`));
    const r = detectEvents(withTrades(sells), NOW);
    const kept = r.events.filter((e) => e.kind === 'large_sell');
    expect(kept).toHaveLength(5);
    expect(kept.map((e) => e.magnitude).sort((a, b) => b - a)).toEqual([12, 11, 6, 5, 4]);
    expect(sig(r, 'event_large_sell')).toMatchObject({ value: 8, severity: 'high' });
    expect(sig(r, 'event_large_sell').summary).toMatch(/^8 events, worst: /);
  });
});

describe('coverage summaries', () => {
  it('liquidity_drop no-event summary states the trade/candle overlap, not the whole candle span', () => {
    const t0 = NOW - 2 * DAY;
    const items = Array.from({ length: 48 }, (_, i) => candle(t0 + i * HOUR, 1)).reverse();
    const s = withTrades([trade(t0 + 10 * HOUR, 'buy', 10), trade(t0 + 10 * HOUR + 30 * 60_000, 'buy', 10)], { ohlcvHour: { items, evidenceId: 'E22' } });
    s.availability.ohlcv = 'ok';
    const x = sig(detectEvents(s, NOW), 'event_liquidity_drop');
    expect(x.severity).toBe('none');
    expect(x.summary).toContain('hours with trade data (last 30 minutes)');
  });

  it('new_pool_drain: old pool says its first 72h are outside the window; young pool has no doubled words', () => {
    const oldS = withTrades([], { ohlcvHour: { items: Array.from({ length: 30 }, (_, i) => candle(NOW - 30 * HOUR + i * HOUR, 1)), evidenceId: 'E22' } });
    oldS.availability.ohlcv = 'ok';
    const old = detectEvents(oldS, NOW);
    expect(sig(old, 'event_new_pool_drain').summary).toContain('outside the checked window');
    const young = base({ pools: [pool({ poolCreatedAt: new Date(NOW - 2 * DAY).toISOString() })], trades: { items: [], evidenceId: 'E20' }, ohlcvHour: { items: Array.from({ length: 30 }, (_, i) => candle(NOW - 30 * HOUR + i * HOUR, 1)), evidenceId: 'E22' } });
    young.availability.trades = 'ok';
    young.availability.ohlcv = 'ok';
    const sm = sig(detectEvents(young, NOW), 'event_new_pool_drain');
    expect(sm.status).toBe('ok');
    expect(sm.summary).not.toMatch(/\bthe the\b/);
    expect(sm.summary).toContain('first 72 hours');
    expect(sm.summary).not.toContain('outside');
  });
});

describe('JUP fixture events', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('JUP fixture → no high/critical events', async () => {
    const snap = await buildJupSnapshot();
    const r = detectEvents(snap, Date.parse('2026-12-06T12:30:00Z'));
    expect(r.signals).toHaveLength(9);
    expect(r.signals.filter((x) => x.severity === 'high' || x.severity === 'critical')).toEqual([]);
    expect(sig(r, 'event_dev_sell')).toMatchObject({ status: 'ok', severity: 'none' });
    for (const k of ['holder_drop', 'holder_spike', 'volume_spike', 'pump_dump', 'liquidity_drop', 'large_sell', 'repeated_sells']) {
      expect(sig(r, `event_${k}`).status, k).toBe('ok');
    }
    for (const x of r.signals) if (x.status === 'ok') expect(x.evidence.length).toBeGreaterThanOrEqual(1);
  });
});
