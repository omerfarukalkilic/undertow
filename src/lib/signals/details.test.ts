import { describe, expect, it } from 'vitest';
import type { ReportDraft } from '@/lib/agent/report-schema';
import { addDerivedEvidence, addEventEvidence } from '@/lib/analyze';
import type { PoolSnap, TokenSnapshot, TradeSnap } from '@/lib/collect';
import { EvidenceStore, type EvidenceId } from '@/lib/evidence';
import { verifyReport, type Figure } from '@/lib/verify';
import { detectEvents, KINDS } from './events';
import { snapshotSignals } from './snapshot';
import type { Signal } from './types';

/*
 * Every number a code summary prints must be citable: the derived evidence carries it as a named field (details).
 * Table-driven: each summary is verified as a claim whose figures are the evidence's own fields, so a new event
 * kind or signal that prints a number without storing it fails here.
 */

const NOW = Date.parse('2026-06-01T00:00:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MIN = 60_000;
const periods = (h24: number | null = null) => ({ m5: null, m15: null, m30: null, h1: null, h6: null, h24 });

const pool = (over: Partial<PoolSnap> = {}): PoolSnap => ({
  address: 'P1', name: 'TKN / SOL', poolCreatedAt: new Date(NOW - 100 * DAY).toISOString(), reserveUsd: 1_000_000,
  fdvUsd: null, marketCapUsd: null, priceChange: periods(), volumeUsd: periods(), tx24h: null,
  baseTokenId: null, quoteTokenId: null, dexId: null, evidenceId: 'E1', ...over,
});
const trade = (t: number, kind: 'buy' | 'sell', volumeUsd: number, wallet = 'WALLET_A'): TradeSnap =>
  ({ t, txHash: `tx${t}${wallet}`, wallet, kind, fromToken: 'a', toToken: 'b', fromAmount: 1, toAmount: 1, priceFromUsd: null, priceToUsd: null, volumeUsd, isAnomalous: false, poolAddress: 'P1', poolDex: null });
const candle = (t: number, close: number, volumeUsd = 100, open = close) => ({ t, open, high: Math.max(open, close), low: Math.min(open, close), close, volumeUsd });
const av = (over: Partial<TokenSnapshot['availability']> = {}): TokenSnapshot['availability'] => ({
  pools: 'ok', info: 'ok', topHolders: 'ok', holdersHistory: 'ok', trades: 'ok', ohlcv: 'ok', mintInfo: 'ok', poolDetails: 'ok', devTrades: 'ok', ...over,
});

// one token that fires every event kind: repeated + large sells, dev sells, volume spike, pump and dump, liquidity pull in a new pool, holder drop
function everyEvent(): TokenSnapshot {
  const t0 = NOW - 2 * DAY;
  const closes = Array.from({ length: 48 }, (_, i) => ({ 20: 1.5, 21: 2.5, 22: 2.5, 23: 1.4 })[i] ?? 1);
  const candles = closes.map((c, i) =>
    i === 30 ? candle(t0 + i * HOUR, 0.65, 100, 1) : candle(t0 + i * HOUR, c, i === 10 || i === 11 ? 5000 : 100));
  const w = t0 + 5 * HOUR;
  return {
    mint: 'MINT_X', name: 'Tkn', symbol: 'TKN',
    pools: [pool({ poolCreatedAt: new Date(t0 - 10 * HOUR).toISOString() })],
    developer: { address: 'DEV_WALLET_X', holdingPct: 1 },
    devTrades: { items: [trade(NOW - 2 * DAY, 'sell', 60_000, 'DEV_WALLET_X'), trade(NOW - DAY, 'sell', 12_345, 'DEV_WALLET_X')], evidenceId: 'E23' },
    trades: {
      items: [
        trade(w, 'sell', 21_000), trade(w + 20 * MIN, 'sell', 21_500), trade(w + 40 * MIN, 'sell', 22_000),
        trade(t0 + 30 * HOUR + 10 * MIN, 'sell', 50_000, 'WALLET_B'),
      ],
      evidenceId: 'E20',
    },
    ohlcvHour: { items: candles.reverse(), evidenceId: 'E22' },
    holdersHistory: { items: [{ t: NOW - 25 * HOUR, count: 1000 }, { t: NOW - 12 * HOUR, count: 900 }, { t: NOW - HOUR, count: 703 }], evidenceId: 'E21' },
    availability: av(),
  };
}

const spike = (): TokenSnapshot => ({
  ...everyEvent(),
  trades: { items: [trade(NOW - 9 * HOUR, 'sell', 100), trade(NOW - HOUR, 'buy', 100)], evidenceId: 'E20' },
  holdersHistory: { items: [{ t: NOW - 25 * HOUR, count: 1000 }, { t: NOW - HOUR, count: 1300 }], evidenceId: 'E21' },
});
// a quiet token: every event signal is ok with no events, so the "none" texts with their spans are covered
const quiet = (): TokenSnapshot => ({
  ...everyEvent(),
  pools: [pool({ poolCreatedAt: new Date(NOW - 2 * DAY).toISOString() })],
  devTrades: { items: [], evidenceId: 'E23' },
  trades: { items: [trade(NOW - 9 * HOUR, 'buy', 100), trade(NOW - 8 * HOUR - 30 * MIN, 'buy', 100)], evidenceId: 'E20' },
  ohlcvHour: { items: Array.from({ length: 30 }, (_, i) => candle(NOW - 30 * HOUR + i * HOUR, 1)).reverse(), evidenceId: 'E22' },
  holdersHistory: { items: [{ t: NOW - 25 * HOUR, count: 1000 }, { t: NOW - HOUR, count: 1000 }], evidenceId: 'E21' },
});

// a token whose snapshot signals all print numbers: more than 10 pools, trades fallback for buy/sell, 7-day holder trend
function snapshotToken(over: Partial<TokenSnapshot> = {}): TokenSnapshot {
  return {
    mint: 'MINT_X', name: 'Tkn', symbol: 'TKN',
    pools: Array.from({ length: 12 }, (_, i) => pool({ address: `P${i}`, evidenceId: `E${i + 1}` as EvidenceId, reserveUsd: 260_000 - i * 1000, fdvUsd: 91_234_567, priceChange: periods(-4.87), volumeUsd: periods(623_456), poolCreatedAt: new Date(NOW - 3.4 * DAY).toISOString() })),
    info: { gtScore: 47.3, evidenceId: 'E30' } as unknown as TokenSnapshot['info'],
    topHolders: { items: Array.from({ length: 10 }, (_, i) => ({ rank: i + 1, address: `H${i}`, label: null, amount: 1, percentage: 6.47, value: null })), evidenceId: 'E31' },
    holdersHistory: { items: [{ t: NOW - 6.8 * DAY, count: 50_810 }, { t: NOW, count: 49_077 }], evidenceId: 'E32' },
    poolDetails: { buyVolumeUsd: periods(), sellVolumeUsd: periods(), netBuyVolumeUsd: null, lockedLiquidityPct: 61.37, baseTokenLiquidityUsd: null, quoteTokenLiquidityUsd: null, evidenceId: 'E33' },
    trades: { items: [trade(NOW - 28 * MIN, 'sell', 300_000), trade(NOW - 2 * MIN, 'buy', 100_000)], evidenceId: 'E34' },
    developer: { address: 'DEV_WALLET_X', holdingPct: 3.41 },
    mintInfo: { mintAuthority: null, freezeAuthority: null, decimals: 6, supply: '1', program: 'token', evidenceId: 'E35' } as unknown as TokenSnapshot['mintInfo'],
    availability: av(),
    ...over,
  };
}
const rising = (): TokenSnapshot => snapshotToken({ holdersHistory: { items: [{ t: NOW - 6.8 * DAY, count: 49_077 }, { t: NOW, count: 50_810 }], evidenceId: 'E32' } });
const withHours24 = (): TokenSnapshot =>
  snapshotToken({ poolDetails: { buyVolumeUsd: periods(120_345), sellVolumeUsd: periods(98_765), netBuyVolumeUsd: null, lockedLiquidityPct: 61.37, baseTokenLiquidityUsd: null, quoteTokenLiquidityUsd: null, evidenceId: 'E33' } });
const onlySells = (): TokenSnapshot =>
  snapshotToken({ poolDetails: undefined, availability: av({ poolDetails: 'skipped' }), trades: { items: [trade(NOW - 28 * MIN, 'sell', 300_000), trade(NOW - 2 * MIN, 'sell', 7_654)], evidenceId: 'E34' } });

/** Figures a model could write for a derived entry: its value and every named field, plain and as a percentage. */
function figuresOf(store: EvidenceStore, id: EvidenceId): Figure[] {
  const v = store.get(id)!.value as Record<string, unknown>;
  return Object.entries(v)
    .filter(([, x]) => typeof x === 'number')
    .flatMap(([path, x]) => [{ value: x as number, evidence: id, path }, { value: x as number, evidence: id, path, unit: 'pct' as const }]);
}

const claimDraft = (text: string, figures: Figure[]): ReportDraft => ({ summary: 'Ok.', keyPoints: [], findings: [{ text, figures }], agentEvents: [] });

const lastId = (ids: EvidenceId[]) => ids[ids.length - 1];

describe('code summaries are fully citable', () => {
  const store = new EvidenceStore();
  const now = NOW;
  const rows: Array<{ what: string; text: string; id: EvidenceId }> = [];
  const kinds = new Set<string>();
  const detailsOf: Array<{ what: string; details: Record<string, number> | undefined }> = [];

  for (const [name, make] of [['every event', everyEvent], ['spike', spike], ['quiet', quiet]] as const) {
    const r = detectEvents(make(), now);
    const sigs = addDerivedEvidence(r.signals, store);
    const events = addEventEvidence(r.events, store);
    for (const e of events) {
      kinds.add(e.kind);
      rows.push({ what: `${name} event ${e.kind}`, text: e.summary, id: lastId(e.evidence) });
      detailsOf.push({ what: `${name} event ${e.kind}`, details: e.details });
    }
    for (const s of sigs) if (s.status === 'ok' && typeof s.value === 'number' && s.id.startsWith('event_') && s.details) rows.push({ what: `${name} signal ${s.id}`, text: s.summary, id: lastId(s.evidence) });
  }
  for (const [name, make] of [['snapshot', snapshotToken], ['24h volumes', withHours24], ['only sells', onlySells], ['rising holders', rising]] as const) {
    const sigs: Signal[] = addDerivedEvidence(snapshotSignals(make(), now), store);
    for (const s of sigs) if (s.status === 'ok' && typeof s.value === 'number') rows.push({ what: `${name} signal ${s.id}`, text: s.summary, id: lastId(s.evidence) });
  }

  it('the scenarios fire every event kind', () => {
    expect([...kinds].sort()).toEqual([...KINDS].sort());
  });

  it.each(rows.map((r) => [r.what, r] as const))('%s: every number in the summary is backed by a field of its derived evidence', (_what, row) => {
    const out = verifyReport(claimDraft(row.text, figuresOf(store, row.id)), store, undefined, NOW);
    expect(out.rejected, row.text).toEqual([]);
    expect(out.findings).toHaveLength(1);
  });

  it('every code event carries details, never named value or inputs', () => {
    expect(detailsOf.length).toBeGreaterThan(0);
    for (const d of detailsOf) {
      expect(Object.keys(d.details ?? {}).length, d.what).toBeGreaterThan(0);
      expect(d.details, d.what).not.toHaveProperty('value');
      expect(d.details, d.what).not.toHaveProperty('inputs');
      for (const v of Object.values(d.details ?? {})) expect(Number.isFinite(v), d.what).toBe(true);
    }
  });

  it('the derived evidence keeps value and inputs next to the details', () => {
    const d = store.list().find((e) => e.source === 'derived:event:repeated_sells')!;
    expect(d.value).toMatchObject({ value: expect.any(Number), inputs: expect.any(Array), sells: 3, usd: 64_500 });
    const s = store.list().find((e) => e.source === 'derived:holder_trend')!;
    expect(s.value).toMatchObject({ from: 50_810, to: 49_077 });
    expect((s.value as { pct: number }).pct).toBeCloseTo(3.4, 1);
  });

  it('a dropped detail is caught: a summary with a number the evidence lacks is rejected', () => {
    const id = store.add('derived:x', 'x', { value: 1, inputs: [] });
    const out = verifyReport(claimDraft('Made 23 sells in 58 minutes worth $83K.', [{ value: 1, evidence: id }]), store);
    expect(out.rejected).toMatchObject([{ claim: 'Made 23 sells in 58 minutes worth $83K.', reason: 'unbacked_number' }]);
  });
});

describe('citing named fields of derived evidence', () => {
  const setup = () => {
    const store = new EvidenceStore();
    const id = store.add('derived:event:dev_sell', 'dev_sell', { usd: 5190, trades: 11, value: 5190, inputs: [] });
    return { store, id };
  };
  it('{ evidence, path: "usd" } passes; the main number still cites without a path', () => {
    const { store, id } = setup();
    const claim = claimDraft('The developer sold $5.19K in 11 trades.', [{ value: 5190, evidence: id, path: 'usd' }, { value: 11, evidence: id, path: 'trades' }]);
    expect(verifyReport(claim, store).rejected).toEqual([]);
    const bare = claimDraft('The developer sold $5.19K.', [{ value: 5190, evidence: id }]);
    expect(verifyReport(bare, store).rejected).toEqual([]);
  });
  it('a wrong field name is rejected as unknown_evidence', () => {
    const { store, id } = setup();
    const claim = claimDraft('The developer sold $5.19K.', [{ value: 5190, evidence: id, path: 'dollars' }]);
    expect(verifyReport(claim, store).rejected).toMatchObject([{ claim: 'The developer sold $5.19K.', reason: 'unknown_evidence' }]);
  });
  it('a field cited with another field\'s value is a value_mismatch', () => {
    const { store, id } = setup();
    const claim = claimDraft('The developer sold 11 trades.', [{ value: 11, evidence: id, path: 'usd' }]);
    expect(verifyReport(claim, store).rejected[0].reason).toBe('value_mismatch');
  });
});

describe('real drops rebuilt with placeholder wallets and the new detail fields', () => {
  it('repeated sells, dev sell, volume spike and holder trend are kept', () => {
    const store = new EvidenceStore();
    const rs = store.add('derived:event:repeated_sells', 'repeated_sells', { value: 5.7, inputs: [], sells: 23, durationMinutes: 58.2, durationHours: 0.97, usd: 83_100, liquidityPct: 5.7 });
    const dev = store.add('derived:event:dev_sell', 'dev_sell', { value: 5190, inputs: [], usd: 5190, trades: 11 });
    const vol = store.add('derived:event:volume_spike', 'volume_spike', { value: 26.4, inputs: [], hourlyUsd: 1_590_000, ratio: 26.4, medianUsd: 60_400 });
    // holder_trend comes from the code path: its derived evidence (pct, days, from, to) is what the model cites
    const trend = addDerivedEvidence(snapshotSignals(snapshotToken(), NOW), store).find((x) => x.id === 'holder_trend')!;
    const ht = lastId(trend.evidence);
    const htPct = store.resolveNumber(ht, 'pct')!;
    const pct = (value: number, evidence: EvidenceId, path: string): Figure => ({ value, evidence, path, unit: 'pct' });
    const draft: ReportDraft = {
      summary: 'Ok.',
      keyPoints: [],
      findings: [
        { text: 'Wallet WALL..ETAA made 23 sells in 58 minutes, totaling about $83K or 5.7% of the top pool\'s liquidity.', figures: [{ value: 23, evidence: rs, path: 'sells' }, { value: 58.2, evidence: rs, path: 'durationMinutes' }, { value: 83_100, evidence: rs, path: 'usd' }, pct(5.7, rs, 'liquidityPct')] },
        { text: 'Developer wallet DEVW..ALLT sold $5.19K in 11 trades.', figures: [{ value: 5190, evidence: dev, path: 'usd' }, { value: 11, evidence: dev, path: 'trades' }] },
        { text: 'Hourly volume reached $1.59M, 26.4x the 7-day hourly median of $60.4K.', figures: [{ value: 1_590_000, evidence: vol, path: 'hourlyUsd' }, { value: 26.4, evidence: vol, path: 'ratio' }, { value: 60_400, evidence: vol, path: 'medianUsd' }] },
        { text: 'The holder count fell 3.4% over about 6.8 days, from 50,810 to 49,077.', figures: [pct(htPct, ht, 'pct'), { value: 6.8, evidence: ht, path: 'days' }, { value: 50_810, evidence: ht, path: 'from' }, { value: 49_077, evidence: ht, path: 'to' }] },
      ],
      agentEvents: [],
    };
    const out = verifyReport(draft, store);
    expect(out.rejected).toEqual([]);
    expect(out.findings).toHaveLength(4);
  });
});
