import { describe, expect, it } from 'vitest';
import type { Claim, VerifiedReport } from '@/lib/agent/report-schema';
import type { Evidence } from '@/lib/evidence';
import { capEvidence, slimEvidence } from './slim-evidence';

const NOW = Date.parse('2026-12-06T12:00:00Z');
const AT = '2026-12-06T12:00:00.000Z';
const ev = (n: number, source: string, label: string, value: unknown): Evidence => ({ id: `E${n}`, source, label, fetchedAt: AT, value });

const trade = (i: number) => ({
  t: NOW - i * 60_000, txHash: `tx${i}`, wallet: `W${i % 7}`, kind: i % 2 ? 'sell' : 'buy', fromToken: 'A', toToken: 'B',
  fromAmount: 1.5, toAmount: 2.5, priceFromUsd: 0.2, priceToUsd: 60, volumeUsd: 10 + i, isAnomalous: false, poolAddress: null, poolDex: null,
});
// newest first, 300 hourly candles = 12.5 days
const candle = (i: number) => ({ t: NOW - i * 3_600_000, open: 1 + i, high: 2 + i, low: 0.5 + i, close: 1.5 + i, volumeUsd: 100 + i });
const TRADES = ev(1, 'coingecko:pool_trades', 'Trades of top pool P (1d)', { items: Array.from({ length: 50 }, (_, i) => trade(i)) });
const OHLCV = ev(2, 'coingecko:pool_ohlcv', 'Hourly OHLCV of top pool P', { items: Array.from({ length: 300 }, (_, i) => candle(i)) });

const report = (...figures: Claim['figures']): VerifiedReport => ({
  summary: 's', keyPoints: [{ text: 'k', figures }], findings: [], agentEvents: [], rejected: [],
});
const fig = (evidence: string, path: string, value: number) => ({ evidence: evidence as `E${number}`, path, value });
const size = (list: Evidence[]) => JSON.stringify(list).length;

describe('slimEvidence', () => {
  it('keeps the trade fields the UI reads, drops the rest, and never changes ids, labels, sources or fetchedAt', () => {
    const [t] = slimEvidence([TRADES], null);
    expect(t).toMatchObject({ id: 'E1', source: TRADES.source, label: TRADES.label, fetchedAt: AT });
    const items = (t.value as { items: Record<string, unknown>[] }).items;
    expect(items).toHaveLength(50);
    expect(items[1]).toEqual({ t: NOW - 60_000, wallet: 'W1', kind: 'sell', volumeUsd: 11 });
    expect(size([t])).toBeLessThan(size([TRADES]) / 2);
  });

  it('keeps the 168 h before the newest candle with all price fields, and counts what it dropped', () => {
    const [o] = slimEvidence([OHLCV], null);
    const v = o.value as { items: ReturnType<typeof candle>[]; omitted: number };
    expect(v.items).toHaveLength(169); // 0..168 h back, newest first
    expect(v.items[0]).toEqual(candle(0));
    expect(v.omitted).toBe(300 - 169);
  });

  it('leaves compact agent-tool records and small records as they are', () => {
    const tool = ev(3, 'coingecko:pool_trades', 'Trades pool P', { fetched: 5, from: null, to: null, items: [{ t: 1, at: 'x', wallet: 'W', kind: 'sell', volumeUsd: 3 }] });
    const pools = ev(4, 'coingecko:token_pools', 'Pool list M', { items: [{ address: 'A' }] });
    expect(slimEvidence([tool, pools], null)).toEqual([tool, pools]);
  });

  it('every figure still resolves to the same number on the slimmed record', () => {
    const r = report(fig('E1', 'items.3.volumeUsd', 13), fig('E2', 'items.168.close', 169.5), fig('E2', 'items.0.volumeUsd', 100));
    const out = slimEvidence([TRADES, OHLCV], r);
    expect(out[0].value).not.toBe(TRADES.value);
    expect(out[1].value).not.toBe(OHLCV.value);
    const s = (e: Evidence, path: string) => path.split('.').reduce<unknown>((a, k) => (a as Record<string, unknown>)[k], e.value);
    expect(s(out[0], 'items.3.volumeUsd')).toBe(13);
    expect(s(out[1], 'items.168.close')).toBe(169.5);
  });

  it('keeps a record unslimmed when a figure points at a field slimming would drop', () => {
    const fromAmount = slimEvidence([TRADES], report(fig('E1', 'items.0.fromAmount', 1.5)));
    expect(fromAmount[0]).toBe(TRADES);
    const oldCandle = slimEvidence([OHLCV], report(fig('E2', 'items.250.close', 251.5)));
    expect(oldCandle[0]).toBe(OHLCV);
    // a figure on another record does not hold this one back
    expect(slimEvidence([TRADES, OHLCV], report(fig('E1', 'items.0.fromAmount', 1.5)))[1].value).not.toBe(OHLCV.value);
  });
});

describe('capEvidence', () => {
  const big = (n: number, bytes: number, source = 'coingecko:token_pools') => ev(n, source, `big ${n}`, { items: 'x'.repeat(bytes) });

  it('returns the list untouched when it fits', () => {
    const list = [big(1, 100)];
    expect(capEvidence(list, null, size, 1000)).toBe(list);
  });

  it('replaces the largest unreferenced records with the marker until under the cap, largest first', () => {
    const list = [big(1, 5000), big(2, 20_000), big(3, 9000), ev(4, 'derived:x', 'd', { value: 1 })];
    const out = capEvidence(list, null, size, 15_000);
    expect(out[1].value).toEqual({ omitted: true, reason: 'size' });
    expect(out[0].value).toBe(list[0].value); // one replacement was enough, the others stay
    expect(out[2].value).toBe(list[2].value);
    expect(size(out)).toBeLessThanOrEqual(15_000);
    expect(out.map((e) => [e.id, e.source, e.label])).toEqual(list.map((e) => [e.id, e.source, e.label]));
  });

  it('never replaces a record a figure references or a record the UI reads', () => {
    const cited = big(1, 50_000);
    const uiTrades = big(2, 40_000, 'coingecko:pool_trades');
    uiTrades.label = 'Trades of top pool P (1d)';
    const uiOhlcv = big(3, 30_000, 'coingecko:pool_ohlcv');
    uiOhlcv.label = 'Hourly OHLCV of top pool P';
    const other = big(4, 10_000);
    const out = capEvidence([cited, uiTrades, uiOhlcv, other], report(fig('E1', 'items', 1)), size, 1000);
    expect(out.slice(0, 3).map((e) => e.value)).toEqual([cited.value, uiTrades.value, uiOhlcv.value]);
    expect(out[3].value).toEqual({ omitted: true, reason: 'size' });
  });

  it('does not replace a record of an agent tool call with a different label than the top pool', () => {
    const toolTrades = big(1, 40_000, 'coingecko:pool_trades');
    toolTrades.label = 'Trades pool P';
    expect(capEvidence([toolTrades], null, size, 1000)[0].value).toEqual({ omitted: true, reason: 'size' });
  });
});
