import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { classifyOutcome, dayZero, outcomeDueAt, selectCohort, summarize, wilson, type CalibrationPageData, type Joined, type SnapshotRecord } from './calibration';

const pool = (address: string, mint: string | null, o: Record<string, unknown> = {}) =>
  ({ address, poolCreatedAt: null, baseTokenId: mint ? `solana_${mint}` : null, ...o }) as never;

describe('selectCohort', () => {
  it('one entry per base mint, list order, no quote tokens, capped per source', () => {
    const quote = new Set(['SOL']);
    const c = selectCohort(
      [
        { source: 'new', pools: [pool('P1', 'A'), pool('P2', 'SOL'), pool('P3', 'A'), pool('P4', null), pool('P5', 'B')] },
        { source: 'trending', pools: [pool('P6', 'B'), pool('P7', 'C'), pool('P8', 'D')] },
      ],
      quote,
      2,
    );
    // B is already taken by `new`, so trending adds C and D
    expect(c.map((e) => [e.mint, e.source, e.pool])).toEqual([
      ['A', 'new', 'P1'],
      ['B', 'new', 'P5'],
      ['C', 'trending', 'P7'],
      ['D', 'trending', 'P8'],
    ]);
  });
});

describe('classifyOutcome', () => {
  const start = { priceUsd: 1, liquidityUsd: 10_000 };
  it('crash by price, liquidity or gone pools; boundary is inclusive', () => {
    expect(classifyOutcome(start, { noPools: false, priceUsd: 0.1, liquidityUsd: 9000, minPriceUsd: 0.05 })).toMatchObject({ status: 'crashed', reasons: ['price'], anyTimeCrash: true });
    expect(classifyOutcome(start, { noPools: false, priceUsd: 0.5, liquidityUsd: 1000, minPriceUsd: 0.4 })).toMatchObject({ status: 'crashed', reasons: ['liquidity'] });
    expect(classifyOutcome(start, { noPools: true, priceUsd: null, liquidityUsd: null, minPriceUsd: null })).toMatchObject({ status: 'crashed', reasons: ['no_pools'] });
  });
  it('survived, but fell 90% at some hour in between', () => {
    expect(classifyOutcome(start, { noPools: false, priceUsd: 0.8, liquidityUsd: 9000, minPriceUsd: 0.08 })).toEqual({ status: 'survived', anyTimeCrash: true, reasons: [] });
  });
  it('unknown without a start price or any end data', () => {
    expect(classifyOutcome({ priceUsd: null, liquidityUsd: 1 }, { noPools: false, priceUsd: 1, liquidityUsd: 1, minPriceUsd: null })).toEqual({ status: 'unknown', reason: 'no_start_price' });
    expect(classifyOutcome(start, { noPools: false, priceUsd: null, liquidityUsd: null, minPriceUsd: null })).toEqual({ status: 'unknown', reason: 'no_end_data' });
  });
});

describe('wilson', () => {
  it('matches known values and stays in [0,1]', () => {
    const [lo, hi] = wilson(5, 10)!;
    expect(lo).toBeCloseTo(0.2366, 3);
    expect(hi).toBeCloseTo(0.7634, 3);
    expect(wilson(0, 5)![0]).toBe(0);
    expect(wilson(5, 5)![1]).toBe(1);
    expect(wilson(0, 0)).toBeNull();
  });
});

describe('summarize', () => {
  const snap = (mint: string, level: SnapshotRecord['level'], sev: 'none' | 'high', rated = true): SnapshotRecord => ({
    mint,
    source: 'new',
    pool: 'P',
    poolCreatedAt: null,
    at: 'T',
    level,
    rated,
    priceUsd: 1,
    liquidityUsd: 1,
    signals: [
      { id: 'dev_sell', status: 'ok', severity: sev, value: null },
      { id: 'top10_share', status: 'unavailable', severity: 'none', value: null },
    ],
  });
  const crashed = { status: 'crashed', anyTimeCrash: true, reasons: ['price'] } as const;
  const survived = { status: 'survived', anyTimeCrash: false, reasons: [] } as const;
  const rows: Joined[] = [
    { snap: snap('A', 'High', 'high'), outcome: crashed },
    { snap: snap('B', 'High', 'high'), outcome: crashed },
    { snap: snap('C', 'High', 'high'), outcome: survived },
    { snap: snap('D', 'Low', 'none'), outcome: survived },
    { snap: snap('E', 'Low', 'none'), outcome: crashed },
    { snap: snap('F', 'Low', 'none', false), outcome: survived },
    { snap: { ...snap('G', 'Low', 'none'), error: 'timeout' }, outcome: survived },
    { snap: snap('H', 'Low', 'none'), outcome: { status: 'unknown', reason: 'no_end_data' } },
  ];
  const r = summarize(rows);

  it('counts exclusions and the base rate', () => {
    expect(r.measured).toBe(6);
    expect(r.excluded).toEqual({ snapshot_failed: 1, no_end_data: 1 });
    expect(r.base).toMatchObject({ n: 6, crashed: 3, rate: 0.5 });
  });
  it('per level, unrated apart', () => {
    expect(r.byLevel.High).toMatchObject({ n: 3, crashed: 2 });
    expect(r.byLevel.Low).toMatchObject({ n: 2, crashed: 1 });
    expect(r.byLevel['Not rated']).toMatchObject({ n: 1, crashed: 0 });
    expect(r.byLevel.Critical.n).toBe(0);
  });
  it('per signal: fired vs quiet, recall, lift; unchecked counted apart', () => {
    const dev = r.signals.find((s) => s.id === 'dev_sell')!;
    expect(dev.fired).toMatchObject({ n: 3, crashed: 2 });
    expect(dev.quiet).toMatchObject({ n: 3, crashed: 1 });
    expect(dev.recall).toBeCloseTo(2 / 3);
    expect(dev.lift).toBeCloseTo(2);
    const top = r.signals.find((s) => s.id === 'top10_share')!;
    expect(top.notChecked).toBe(6);
    expect(top.fired.n).toBe(0);
  });
});

describe('outcome timing and the page data', () => {
  it('the outcome is due a week after the last record, never before', () => {
    expect(outcomeDueAt([{ at: '2026-12-07T13:07:00.000Z' }, { at: '2026-12-07T13:13:00.000Z' }])).toBe('2026-12-14T13:13:00.000Z');
    expect(outcomeDueAt([])).toBeNull();
  });

  it('the committed page data says exactly what the committed snapshot says', () => {
    const { records } = JSON.parse(readFileSync('calibration/2026-12-07/snapshot.json', 'utf8')) as { records: SnapshotRecord[] };
    const page = JSON.parse(readFileSync('src/fixtures/calibration.json', 'utf8')) as CalibrationPageData;
    const { report, ...day0 } = page;
    expect(day0).toEqual(dayZero(records));
    if (report) expect(report.primary.measured + Object.values(report.primary.excluded).reduce((a, b) => a + b, 0)).toBe(records.length);
  });
});
