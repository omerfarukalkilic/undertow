import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PoolSnap, TokenSnapshot } from '@/lib/collect';
import { computeLevel } from './level';
import { snapshotSignals } from './snapshot';
import { buildJupSnapshot } from './test-helpers';
import type { Signal } from './types';

const NOW = Date.parse('2026-06-01T00:00:00Z');
const DAY = 86_400_000;
const periods = (h24: number | null) => ({ m5: null, m15: null, m30: null, h1: null, h6: null, h24 });

const pool = (over: Partial<PoolSnap> = {}): PoolSnap => ({
  address: 'P1',
  name: 'TKN / SOL',
  poolCreatedAt: new Date(NOW - 100 * DAY).toISOString(),
  reserveUsd: 1_000_000,
  fdvUsd: 5_000_000,
  marketCapUsd: null,
  priceChange: periods(2),
  volumeUsd: periods(500_000),
  tx24h: null,
  baseTokenId: null,
  quoteTokenId: null,
  dexId: null,
  evidenceId: 'E1',
  ...over,
});

// healthy synthetic snapshot: every signal ok and severity none
function healthy(): TokenSnapshot {
  return {
    mint: 'M',
    name: 'Tkn',
    symbol: 'TKN',
    pools: [pool()],
    poolsEvidenceId: 'E8',
    info: { gtScore: 80, evidenceId: 'E2' } as unknown as TokenSnapshot['info'],
    topHolders: { items: [{ rank: 1, address: 'a', label: null, amount: 1, percentage: 10, value: null }], evidenceId: 'E3' },
    holdersHistory: {
      items: [
        { t: NOW - 7 * DAY, count: 1000 },
        { t: NOW, count: 1010 },
      ],
      evidenceId: 'E4',
    },
    poolDetails: {
      buyVolumeUsd: periods(100),
      sellVolumeUsd: periods(100),
      netBuyVolumeUsd: null,
      lockedLiquidityPct: 90,
      baseTokenLiquidityUsd: null,
      quoteTokenLiquidityUsd: null,
      evidenceId: 'E5',
    },
    developer: { address: 'D', holdingPct: 1 },
    devTrades: { items: [], evidenceId: 'E6' },
    mintInfo: { mintAuthority: null, freezeAuthority: null, decimals: 6, supply: '1', program: 'token', evidenceId: 'E7' } as unknown as TokenSnapshot['mintInfo'],
    availability: {
      pools: 'ok', info: 'ok', topHolders: 'ok', holdersHistory: 'ok', trades: 'skipped',
      ohlcv: 'skipped', mintInfo: 'ok', poolDetails: 'ok', devTrades: 'ok',
    },
  };
}
const sig = (s: TokenSnapshot, id: string) => snapshotSignals(s, NOW).find((x) => x.id === id)!;
const mk = (id: string, status: Signal['status'], severity: Signal['severity']): Signal => ({
  id: id as Signal['id'], status, severity, value: null, summary: 'x', evidence: [],
});

describe('snapshotSignals', () => {
  it('healthy snapshot: all 13 signals ok, none severity, Low', () => {
    const sigs = snapshotSignals(healthy(), NOW);
    expect(sigs).toHaveLength(13);
    expect(sigs.every((x) => x.status === 'ok' && x.severity === 'none')).toBe(true);
    expect(computeLevel(sigs)).toBe('Low');
  });

  it('mint authority open → level at least High', () => {
    const s = healthy();
    s.mintInfo!.mintAuthority = 'SomeAuthority';
    const sigs = snapshotSignals(s, NOW);
    expect(sigs.find((x) => x.id === 'mint_authority')).toMatchObject({ status: 'ok', severity: 'high', value: true });
    expect(['High', 'Critical']).toContain(computeLevel(sigs));
  });

  it('freeze authority open → high', () => {
    const s = healthy();
    s.mintInfo!.freezeAuthority = 'X';
    expect(sig(s, 'freeze_authority')).toMatchObject({ severity: 'high', value: true });
  });

  it('no pools → liquidity high with summary "No trading pools found"', () => {
    const s = healthy();
    s.pools = [];
    expect(sig(s, 'liquidity')).toMatchObject({ status: 'ok', severity: 'high', summary: 'No trading pools found' });
  });

  it('thresholds: top10_share', () => {
    const at = (p: number) => {
      const s = healthy();
      s.topHolders!.items[0].percentage = p;
      return sig(s, 'top10_share').severity;
    };
    expect([at(50), at(50.1), at(80.1), at(95.1)]).toEqual(['none', 'medium', 'high', 'critical']);
  });

  it('top10_share leaves out pool accounts (by label or pool address), and says so', () => {
    const s = healthy();
    const pool = s.pools[0].address;
    s.topHolders!.items = [
      { rank: 1, address: 'curve', label: 'LP', amount: 1, percentage: 85, value: null },
      { rank: 2, address: pool, label: null, amount: 1, percentage: 5, value: null },
      ...Array.from({ length: 10 }, (_, i) => ({ rank: i + 3, address: `w${i}`, label: null, amount: 1, percentage: 0.6, value: null })),
    ];
    const t = sig(s, 'top10_share');
    expect(t).toMatchObject({ severity: 'none', details: { poolAccounts: 2, poolShare: 90 } });
    expect(t.value).toBeCloseTo(6);
    expect(t.summary).toBe('Top 10 holders own 6% of supply (not counting 2 pool accounts with 90%)');
  });

  it('top10_share sums only the first 10 holders', () => {
    const s = healthy();
    s.topHolders!.items = Array.from({ length: 12 }, (_, i) => ({ rank: i + 1, address: `a${i}`, label: null, amount: 1, percentage: 6, value: null }));
    expect(sig(s, 'top10_share')).toMatchObject({ value: 60, severity: 'medium' });
    expect(sig(s, 'top10_share').summary).toBe('Top 10 holders own 60% of supply');
  });

  it('thresholds: liquidity', () => {
    const at = (r: number) => {
      const s = healthy();
      s.pools = [pool({ reserveUsd: r })];
      return sig(s, 'liquidity').severity;
    };
    expect([at(100_000), at(99_999), at(9_999)]).toEqual(['none', 'medium', 'high']);
  });

  it('thresholds: vol_liq_ratio', () => {
    const at = (v: number) => {
      const s = healthy();
      s.pools = [pool({ reserveUsd: 100, volumeUsd: periods(v) })];
      return sig(s, 'vol_liq_ratio').severity;
    };
    expect([at(500), at(501), at(2001)]).toEqual(['none', 'medium', 'high']);
  });

  it('thresholds: buy_sell_imbalance from poolDetails', () => {
    const at = (sell: number, buy: number) => {
      const s = healthy();
      s.poolDetails!.sellVolumeUsd = periods(sell);
      s.poolDetails!.buyVolumeUsd = periods(buy);
      return sig(s, 'buy_sell_imbalance');
    };
    expect([at(200, 100).severity, at(201, 100).severity, at(501, 100).severity]).toEqual(['none', 'medium', 'high']);
    expect(at(10, 0)).toMatchObject({ severity: 'high', status: 'ok', value: 10, summary: 'Only sells in last 24h ($10)' });
  });

  it('buy_sell_imbalance falls back to trades with the real time span', () => {
    const s = healthy();
    s.poolDetails = undefined;
    s.availability.poolDetails = 'error';
    s.availability.trades = 'ok';
    const tr = (kind: string, t: number, volumeUsd: number) => ({ t, kind, volumeUsd }) as never;
    s.trades = { items: [tr('sell', NOW, 600), tr('buy', NOW - 5 * 3_600_000, 100)], evidenceId: 'E9' };
    const g = sig(s, 'buy_sell_imbalance');
    expect(g).toMatchObject({ severity: 'high', value: 6, evidence: ['E9'] });
    expect(g.summary).toContain('(last 5 hours of trades)');
  });

  it('liquidity leaves out reserves that barely trade (24h volume under 1% of reserve) and says so', () => {
    const s = healthy();
    s.pools = [
      pool({ address: 'REAL', reserveUsd: 50_000, volumeUsd: periods(20_000), evidenceId: 'E1' }),
      pool({ address: 'SPOOF', reserveUsd: 9_000_000_000, volumeUsd: periods(250_000), evidenceId: 'E9', fdvUsd: null }),
    ];
    const l = sig(s, 'liquidity');
    expect(l).toMatchObject({ severity: 'medium', value: 50_000 });
    expect(l.summary).toBe('Total liquidity is $50K across 1 traded pool (1 pool holding $9B left out: under 1% of it traded in 24h)');
    expect(l.details).toEqual({ pools: 1, leftOut: 1, leftOutUsd: 9_000_000_000, minTurnoverPct: 1 });
    // FDV is compared with the counted liquidity
    expect(sig(s, 'fdv_liq_ratio').value).toBe(100);
  });

  it('only spoofed or dead pools → no counted liquidity → high', () => {
    const s = healthy();
    s.pools = [pool({ reserveUsd: 2_000_000, volumeUsd: periods(10) })];
    expect(sig(s, 'liquidity')).toMatchObject({ severity: 'high', value: 0 });
    expect(sig(s, 'fdv_liq_ratio').status).toBe('unavailable');
  });

  it('a pool with unknown volume still counts', () => {
    const s = healthy();
    s.pools = [pool({ reserveUsd: 300_000, volumeUsd: null })];
    expect(sig(s, 'liquidity')).toMatchObject({ severity: 'none', value: 300_000 });
  });

  it('summaries use the shared formatter and agree in number (M1)', () => {
    const s = healthy();
    s.pools = [pool({ reserveUsd: 1_767_861 })];
    expect(sig(s, 'liquidity').summary).toBe('Total liquidity is $1.77M across 1 traded pool');
    s.pools = [pool({ reserveUsd: 1_000_000 }), pool({ address: 'P2', reserveUsd: 767_861, evidenceId: 'E9' })];
    expect(sig(s, 'liquidity').summary).toBe('Total liquidity is $1.77M across 2 traded pools');
    s.pools = [pool({ reserveUsd: 100, fdvUsd: 1_234_567_890 })];
    expect(sig(s, 'fdv_liq_ratio').summary).toBe('FDV is 12,345,678.9x liquidity ($1.23B vs $100)');
    s.pools = [pool({ poolCreatedAt: new Date(NOW - 1 * DAY).toISOString() })];
    expect(sig(s, 'pool_age').summary).toBe('Main trading pool is 1 day old');
  });

  it('a zero-length trades window does not say "last 0 hours"', () => {
    const s = healthy();
    s.poolDetails = undefined;
    s.availability.poolDetails = 'error';
    s.availability.trades = 'ok';
    const tr = (kind: string, t: number, volumeUsd: number) => ({ t, kind, volumeUsd }) as never;
    s.trades = { items: [tr('sell', NOW, 600), tr('buy', NOW, 100)], evidenceId: 'E9' };
    const g = sig(s, 'buy_sell_imbalance');
    expect(g.summary).not.toContain('0 hours');
    expect(g.summary).toContain('(a span under 1 minute of trades)');
  });

  it('buy_sell_imbalance unavailable without poolDetails or trades', () => {
    const s = healthy();
    s.poolDetails = undefined;
    s.availability.poolDetails = 'plan';
    s.availability.trades = 'error';
    expect(sig(s, 'buy_sell_imbalance')).toMatchObject({ status: 'unavailable', severity: 'none', value: null });
  });

  it('thresholds: pool_age', () => {
    const at = (days: number) => {
      const s = healthy();
      s.pools = [pool({ poolCreatedAt: new Date(NOW - days * DAY).toISOString() })];
      return sig(s, 'pool_age').severity;
    };
    expect([at(7), at(6.9), at(2.9)]).toEqual(['none', 'medium', 'high']);
  });

  it('thresholds: price_move uses absolute 24h change', () => {
    const at = (c: number) => {
      const s = healthy();
      s.pools = [pool({ priceChange: periods(c) })];
      return sig(s, 'price_move').severity;
    };
    expect([at(-30), at(-31), at(61), at(-65)]).toEqual(['none', 'medium', 'high', 'high']);
  });

  describe('price_move when the mint is the quote token (mint-priced hourly candles)', () => {
    const H = 3_600_000;
    const quote = (candles: Array<[hoursAgo: number, close: number]>) => {
      const s = healthy();
      s.pools = [pool({ baseTokenId: 'solana_OTHER', quoteTokenId: 'solana_M', priceChange: periods(900) })];
      s.ohlcvHour = { items: candles.map(([h, c]) => ({ t: NOW - h * H, open: c, high: c, low: c, close: c, volumeUsd: 1 })), evidenceId: 'E9' };
      s.availability = { ...s.availability, ohlcv: 'ok' };
      return sig(s, 'price_move');
    };
    it('compares the newest close with the close that stood 24h before now', () => {
      // the 26h-old candle ended 25h ago: its close was the price when the 24h window opened
      expect(quote([[1, 2], [10, 1.5], [26, 1], [40, 0.1]])).toMatchObject({ status: 'ok', value: 100, evidence: ['E9'] });
    });
    it('a sparse token: the last trade 3 days ago and nothing since is no move, not a 3-day change', () => {
      expect(quote([[72, 5], [96, 1]])).toMatchObject({ status: 'ok', value: 0 });
    });
    it('the newest candle is not stretched into the window: a stale last candle measures from now', () => {
      // newest candle 20h ago: the price 24h before NOW was the 30h-old close (2), not the 50h-old one (1)
      expect(quote([[20, 3], [30, 2], [50, 1]])).toMatchObject({ status: 'ok', value: 50 });
    });
    it('no candle old enough to know the price 24h ago → unavailable', () => {
      expect(quote([[1, 2], [20, 1]])).toMatchObject({ status: 'unavailable', value: null });
    });
  });

  it('thresholds: fdv_liq_ratio', () => {
    const at = (fdv: number) => {
      const s = healthy();
      s.pools = [pool({ reserveUsd: 100, fdvUsd: fdv })];
      return sig(s, 'fdv_liq_ratio').severity;
    };
    expect([at(5000), at(5001), at(20000), at(20001), at(1_000_000)]).toEqual(['none', 'low', 'low', 'medium', 'medium']);
  });

  it('thresholds: gt_score; null score is unavailable', () => {
    const at = (g: number | null) => {
      const s = healthy();
      s.info!.gtScore = g;
      return sig(s, 'gt_score');
    };
    expect([at(50).severity, at(49).severity, at(29).severity]).toEqual(['none', 'medium', 'high']);
    expect(at(null)).toMatchObject({ status: 'unavailable', value: null });
  });

  it('thresholds: holder_trend (decline 10% medium, 25% high)', () => {
    const at = (last: number) => {
      const s = healthy();
      s.holdersHistory!.items = [{ t: NOW - 7 * DAY, count: 1000 }, { t: NOW, count: last }];
      return sig(s, 'holder_trend').severity;
    };
    expect([at(950), at(900), at(750), at(2000)]).toEqual(['none', 'medium', 'high', 'none']);
  });

  it('thresholds: dev_holding', () => {
    const at = (p: number) => {
      const s = healthy();
      s.developer = { address: 'D', holdingPct: p };
      return sig(s, 'dev_holding').severity;
    };
    expect([at(5), at(5.1), at(20.1)]).toEqual(['none', 'medium', 'high']);
  });

  it('thresholds: lp_locked; null is unavailable', () => {
    const at = (p: number | null) => {
      const s = healthy();
      s.poolDetails!.lockedLiquidityPct = p;
      return sig(s, 'lp_locked');
    };
    expect([at(50).severity, at(49).severity]).toEqual(['none', 'medium']);
    expect(at(null).status).toBe('unavailable');
  });

  it('status mapping: skipped → not_checked, plan/error/not_found → unavailable', () => {
    const s = healthy();
    s.availability = { ...s.availability, topHolders: 'skipped', holdersHistory: 'skipped', poolDetails: 'plan', mintInfo: 'error', info: 'error' };
    expect(sig(s, 'top10_share').status).toBe('not_checked');
    expect(sig(s, 'holder_trend').status).toBe('not_checked');
    expect(sig(s, 'lp_locked').status).toBe('unavailable');
    expect(sig(s, 'mint_authority').status).toBe('unavailable');
    expect(sig(s, 'dev_holding').status).toBe('unavailable');
  });

  it('dev_holding does not depend on devTrades: plan + info ok + holdingPct 12 → ok/medium', () => {
    const s = healthy();
    s.availability.devTrades = 'plan';
    s.developer = { address: 'D', holdingPct: 12 };
    expect(sig(s, 'dev_holding')).toMatchObject({ status: 'ok', severity: 'medium', value: 12 });
  });

  it('dev_holding unavailable without a developer address', () => {
    const s = healthy();
    s.developer = undefined;
    expect(sig(s, 'dev_holding').status).toBe('unavailable');
  });

  it('open mint and freeze authority together (an issuer-run token like USDC) → High, not Critical', () => {
    const s = healthy();
    s.mintInfo!.mintAuthority = 'X';
    s.mintInfo!.freezeAuthority = 'Y';
    expect(computeLevel(snapshotSignals(s, NOW))).toBe('High');
  });

  it('info skipped → dev_holding not_checked', () => {
    const s = healthy();
    s.availability.info = 'skipped';
    expect(sig(s, 'dev_holding').status).toBe('not_checked');
  });

  it('every ok signal has >=1 evidence id, non-ok have none severity and null value; summaries <=120 chars', () => {
    const variants: TokenSnapshot[] = [healthy()];
    const bad = healthy();
    bad.availability = { ...bad.availability, topHolders: 'plan', info: 'error', poolDetails: 'skipped' };
    variants.push(bad);
    const none = healthy();
    none.pools = [];
    variants.push(none);
    for (const v of variants) {
      for (const x of snapshotSignals(v, NOW)) {
        if (x.status === 'ok') expect(x.evidence.length).toBeGreaterThanOrEqual(1);
        if (x.status !== 'ok') expect(x).toMatchObject({ severity: 'none', value: null });
        expect(x.summary.length).toBeLessThanOrEqual(120);
      }
    }
  });

  it('same snapshot twice → identical signals and level', () => {
    const s = healthy();
    s.mintInfo!.mintAuthority = 'X';
    const a = snapshotSignals(s, NOW);
    const b = snapshotSignals(s, NOW);
    expect(a).toEqual(b);
    expect(computeLevel(a)).toBe(computeLevel(b));
  });
});

describe('computeLevel', () => {
  it('unavailable and not_checked signals are ignored', () => {
    expect(computeLevel([mk('mint_authority', 'unavailable', 'critical'), mk('top10_share', 'not_checked', 'high'), mk('gt_score', 'ok', 'none')])).toBe('Low');
  });
  it('maps max severity', () => {
    expect(computeLevel([mk('gt_score', 'ok', 'low')])).toBe('Low');
    expect(computeLevel([mk('gt_score', 'ok', 'medium')])).toBe('Medium');
    expect(computeLevel([mk('gt_score', 'ok', 'high')])).toBe('High');
    expect(computeLevel([mk('gt_score', 'ok', 'critical')])).toBe('Critical');
    expect(computeLevel([])).toBe('Low');
  });
  it('three mediums escalate to High; two highs escalate to Critical', () => {
    const m = (id: string) => mk(id, 'ok', 'medium');
    const h = (id: string) => mk(id, 'ok', 'high');
    expect(computeLevel([m('a'), m('b')])).toBe('Medium');
    expect(computeLevel([m('a'), m('b'), m('c')])).toBe('High');
    expect(computeLevel([h('a')])).toBe('High');
    expect(computeLevel([h('a'), h('b')])).toBe('Critical');
  });
  it('the two authority signals count as one high; with another high it is Critical', () => {
    const h = (id: string) => mk(id, 'ok', 'high');
    expect(computeLevel([h('mint_authority'), h('freeze_authority')])).toBe('High');
    expect(computeLevel([h('mint_authority'), h('freeze_authority'), h('liquidity')])).toBe('Critical');
    expect(computeLevel([h('mint_authority'), h('liquidity')])).toBe('Critical');
  });
});

// --- JUP fixture sanity check, built through collectTokenData with mocked fetch/rpc (see test-helpers.ts)
describe('JUP fixture', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('JUP fixture → level Low or Medium; top10_share and fdv_liq_ratio are medium', async () => {
    const snap = await buildJupSnapshot();

    const sigs = snapshotSignals(snap, Date.parse('2026-06-01T00:00:00Z'));
    const level = computeLevel(sigs);
    const sev = (id: string) => sigs.find((x) => x.id === id)!.severity;
    expect(sev('top10_share')).toBe('medium');
    expect(sev('fdv_liq_ratio')).toBe('medium');
    expect(['Low', 'Medium']).toContain(level);
    for (const x of sigs) if (x.status === 'ok') expect(x.evidence.length).toBeGreaterThanOrEqual(1);
  });
});
