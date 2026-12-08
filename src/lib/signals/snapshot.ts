import { mintSide } from '@/lib/coingecko/orient';
import { countedLiquidity, MIN_DAILY_TURNOVER, pickTopPool } from '@/lib/coingecko/top-pool';
import type { AvailabilityKey, PoolSnap, TokenSnapshot } from '@/lib/collect';
import type { EvidenceId } from '@/lib/evidence';
import { formatNum, formatUsd, formatWindow, plural } from '@/lib/format';
import type { Severity, Signal, SnapshotSignalId } from './types';

// CoinGecko top-holder labels for pool / AMM / bonding-curve accounts (e.g. "LP")
const POOL_LABEL_RE = /\b(?:lp|pool|amm|liquidity|bonding[\s-]?curve|curve)\b/i;

/*
 * Thresholds (brief, Task 4). Pure function, no I/O. Source fields per signal:
 *   mint_authority / freeze_authority  mintInfo.mintAuthority / freezeAuthority (null = revoked)
 *   top10_share         sum of topHolders.items[0..9].percentage (percent units)
 *   liquidity           sum of reserveUsd over traded pools (countedLiquidity: 24h volume >= 1% of reserve; zero pools = high)
 *   vol_liq_ratio       top pool volumeUsd.h24 / top pool reserveUsd
 *   buy_sell_imbalance  poolDetails sellVolumeUsd.h24 / buyVolumeUsd.h24; fallback trades.items (kind sell vs buy, volumeUsd)
 *   pool_age            top pool poolCreatedAt vs `now`
 *   price_move          |top pool priceChange.h24|; mint-priced ohlcvHour close vs ~24h earlier when the mint is the quote token
 *   fdv_liq_ratio       top pool fdvUsd / total (traded) liquidity
 *   gt_score            info.gtScore
 *   holder_trend        holdersHistory first vs last point (decline %)
 *   dev_holding         developer.holdingPct (needs info available; devTrades not required)
 *   lp_locked           poolDetails.lockedLiquidityPct
 */

type Status = Signal['status'];

const num = formatNum;
const usd = formatUsd;

// minutes and hours of a data span the summary prints as "last 5 hours" / "last 30 minutes" (none when not printed)
const spanDetails = (ms: number | null): Record<string, number> => (ms === null ? {} : { spanMinutes: ms / 60_000, spanHours: ms / 3_600_000 });

// severity for "bigger is worse" metrics, strictly greater than each threshold
function above(v: number, medium: number, high: number, critical?: number): Severity {
  if (critical !== undefined && v > critical) return 'critical';
  if (v > high) return 'high';
  if (v > medium) return 'medium';
  return 'none';
}
// severity for "smaller is worse" metrics, strictly less than each threshold
function below(v: number, medium: number, high?: number): Severity {
  if (high !== undefined && v < high) return 'high';
  if (v < medium) return 'medium';
  return 'none';
}

// not_checked when any source was skipped (quick mode), unavailable when any other source is not ok
export function sourceStatus(av: TokenSnapshot['availability'], ...keys: AvailabilityKey[]): Status | 'go' {
  if (keys.some((k) => av[k] === 'skipped')) return 'not_checked';
  if (keys.some((k) => av[k] !== 'ok')) return 'unavailable';
  return 'go';
}

export function snapshotSignals(s: TokenSnapshot, now: number = Date.now()): Signal[] {
  const av = s.availability;
  const status = (...keys: AvailabilityKey[]) => sourceStatus(av, ...keys);
  const miss = (id: SnapshotSignalId, st: Status, what: string): Signal => ({
    id,
    status: st,
    severity: 'none',
    value: null,
    summary: st === 'not_checked' ? `${what}: not checked in quick mode` : `${what}: data unavailable`,
    evidence: [],
  });
  // details: every number the summary prints besides `value`, unrounded (cited through the derived evidence)
  const ok = (id: SnapshotSignalId, severity: Severity, value: number | boolean | null, summary: string, evidence: EvidenceId[], details?: Record<string, number>): Signal => ({
    id,
    status: 'ok',
    severity,
    value,
    summary,
    evidence,
    ...(details ? { details } : {}),
  });

  const top: PoolSnap | undefined = pickTopPool(s.pools);
  const liq = countedLiquidity(s.pools);
  const totalLiq = liq.usd;
  const poolEv = s.pools.map((p) => p.evidenceId);
  const out: Signal[] = [];

  // --- authorities
  for (const [id, key, label] of [
    ['mint_authority', 'mintAuthority', 'Mint authority'],
    ['freeze_authority', 'freezeAuthority', 'Freeze authority'],
  ] as const) {
    const g = status('mintInfo');
    if (g !== 'go' || !s.mintInfo) out.push(miss(id, g === 'go' ? 'unavailable' : g, label));
    else {
      const open = s.mintInfo[key] !== null;
      out.push(ok(id, open ? 'high' : 'none', open, `${label} is ${open ? 'still active' : 'revoked'}`, [s.mintInfo.evidenceId]));
    }
  }

  // --- top10_share
  {
    const g = status('topHolders');
    const items = s.topHolders?.items ?? [];
    if (g !== 'go' || !s.topHolders || items.length === 0) out.push(miss('top10_share', g === 'go' ? 'unavailable' : g, 'Top holder share'));
    else {
      // the pool's (or bonding curve's) own reserve is liquidity, not a holder: on a new token it can be most of the
      // supply and would read as extreme concentration. Left out when the API labels it or its address is a pool.
      const poolAddrs = new Set(s.pools.map((p) => p.address));
      const isPool = (h: (typeof items)[number]) => poolAddrs.has(h.address) || (h.label !== null && POOL_LABEL_RE.test(h.label));
      const pools = items.filter(isPool);
      const first = items.filter((h) => !isPool(h)).slice(0, 10);
      const share = first.reduce((sum, h) => sum + h.percentage, 0);
      const poolShare = pools.reduce((sum, h) => sum + h.percentage, 0);
      const who = first.length === 10 ? 'Top 10 holders' : `Top ${first.length} holders`;
      const note = pools.length ? ` (not counting ${pools.length === 1 ? 'a pool account' : `${pools.length} pool accounts`} with ${num(poolShare)}%)` : '';
      out.push(
        ok('top10_share', above(share, 50, 80, 95), share, `${who} own ${num(share)}% of supply${note}`, [s.topHolders.evidenceId], {
          holders: first.length,
          ...(pools.length ? { poolAccounts: pools.length, poolShare } : {}),
        }),
      );
    }
  }

  // --- liquidity
  {
    const g = status('pools');
    if (g !== 'go') out.push(miss('liquidity', g, 'Liquidity'));
    else if (s.pools.length === 0) out.push(ok('liquidity', 'high', 0, 'No trading pools found', s.poolsEvidenceId ? [s.poolsEvidenceId] : []));
    else {
      const sev = below(totalLiq, 100_000, 10_000);
      const left = liq.leftOut ? ` (${plural(liq.leftOut, 'pool')} holding ${usd(liq.leftOutUsd)} left out: under 1% of it traded in 24h)` : '';
      out.push(ok('liquidity', sev, totalLiq, `Total liquidity is ${usd(totalLiq)} across ${plural(liq.counted, 'traded pool')}${left}`, poolEv, { pools: liq.counted, ...(liq.leftOut ? { leftOut: liq.leftOut, leftOutUsd: liq.leftOutUsd, minTurnoverPct: MIN_DAILY_TURNOVER * 100 } : {}) }));
    }
  }

  // --- vol_liq_ratio
  {
    const g = status('pools');
    const vol = top?.volumeUsd?.h24 ?? null;
    if (g !== 'go' || !top || vol === null || top.reserveUsd <= 0) out.push(miss('vol_liq_ratio', g === 'go' ? 'unavailable' : g, 'Volume to liquidity'));
    else {
      const r = vol / top.reserveUsd;
      out.push(ok('vol_liq_ratio', above(r, 5, 20), r, `24h volume is ${num(r)}x liquidity (${usd(vol)} vs ${usd(top.reserveUsd)})`, [top.evidenceId], { volumeUsd: vol, liquidityUsd: top.reserveUsd }));
    }
  }

  // --- buy_sell_imbalance
  {
    const pd = s.poolDetails;
    const buy = pd?.buyVolumeUsd?.h24 ?? null;
    const sell = pd?.sellVolumeUsd?.h24 ?? null;
    let sellUsd: number | null = null;
    let buyUsd: number | null = null;
    let ev: EvidenceId[] = [];
    let tail = '24h';
    let span: number | null = null;
    if (av.poolDetails === 'ok' && pd && buy !== null && sell !== null) {
      sellUsd = sell;
      buyUsd = buy;
      ev = [pd.evidenceId];
    } else if (av.trades === 'ok' && s.trades && s.trades.items.length > 0) {
      sellUsd = 0;
      buyUsd = 0;
      let lo = Infinity;
      let hi = -Infinity;
      for (const t of s.trades.items) {
        if (t.kind === 'sell') sellUsd += t.volumeUsd ?? 0;
        else if (t.kind === 'buy') buyUsd += t.volumeUsd ?? 0;
        lo = Math.min(lo, t.t);
        hi = Math.max(hi, t.t);
      }
      tail = `${formatWindow(hi - lo)} of trades`;
      span = hi - lo;
      ev = [s.trades.evidenceId];
    }
    if (sellUsd === null || buyUsd === null || (sellUsd === 0 && buyUsd === 0)) {
      const st = av.poolDetails === 'skipped' && av.trades === 'skipped' ? 'not_checked' : 'unavailable';
      out.push(miss('buy_sell_imbalance', st, 'Buy/sell balance'));
    } else if (buyUsd === 0) {
      out.push(ok('buy_sell_imbalance', 'high', sellUsd, `Only sells in ${tail === '24h' ? 'last 24h' : tail} (${usd(sellUsd)})`, ev, spanDetails(span)));
    } else {
      const r = sellUsd / buyUsd;
      const label = tail === '24h' ? '24h' : `(${tail})`;
      const text = tail === '24h' ? `24h sell volume is ${num(r)}x buy volume` : `Sell volume is ${num(r)}x buy volume ${label}`;
      out.push(ok('buy_sell_imbalance', above(r, 2, 5), r, text, ev, { sellUsd, buyUsd, ...spanDetails(span) }));
    }
  }

  // --- pool_age
  {
    const g = status('pools');
    const created = top?.poolCreatedAt ? Date.parse(top.poolCreatedAt) : NaN;
    if (g !== 'go' || !top || Number.isNaN(created)) out.push(miss('pool_age', g === 'go' ? 'unavailable' : g, 'Pool age'));
    else {
      const days = (now - created) / 86_400_000;
      out.push(ok('pool_age', below(days, 7, 3), days, `Main trading pool is ${plural(days, 'day')} old`, [top.evidenceId]));
    }
  }

  // --- price_move
  {
    const g = status('pools');
    // priceChange is the base token's: when the mint is the quote token, use the mint-priced hourly candles instead
    if (g === 'go' && top && mintSide(top, s.mint) === 'quote') {
      // Last traded price now vs 24h ago: `now` is the newest close; `then` is the close of the newest candle that ended
      // by now - 24h (candles exist only for hours with trades, so its price held until the window opened). Anchored
      // on `now`, not on the newest candle, so a quiet token cannot stretch the window. No candle that old: unavailable.
      const c = s.ohlcvHour?.items ?? []; // newest first
      const last = c[0];
      const prev = c.find((x) => x.t + 3_600_000 <= now - 86_400_000);
      if (!s.ohlcvHour || !last || !prev || prev.close <= 0) out.push(miss('price_move', av.ohlcv === 'skipped' ? 'not_checked' : 'unavailable', 'Price move'));
      else {
        const m = Math.abs((last.close / prev.close - 1) * 100);
        out.push(ok('price_move', above(m, 30, 60), m, `Price moved ${num(m)}% in 24h`, [s.ohlcvHour.evidenceId], { fromPrice: prev.close, toPrice: last.close }));
      }
    } else {
      const ch = top?.priceChange?.h24 ?? null;
      if (g !== 'go' || !top || ch === null) out.push(miss('price_move', g === 'go' ? 'unavailable' : g, 'Price move'));
      else {
        const m = Math.abs(ch);
        out.push(ok('price_move', above(m, 30, 60), m, `Price moved ${num(m)}% in 24h`, [top.evidenceId]));
      }
    }
  }

  // --- fdv_liq_ratio
  {
    const g = status('pools');
    const fdv = top?.fdvUsd ?? null;
    if (g !== 'go' || !top || fdv === null || totalLiq <= 0) out.push(miss('fdv_liq_ratio', g === 'go' ? 'unavailable' : g, 'FDV to liquidity'));
    else {
      const r = fdv / totalLiq;
      out.push(ok('fdv_liq_ratio', (r > 200 ? 'medium' : r > 50 ? 'low' : 'none') satisfies Severity, r, `FDV is ${num(r)}x liquidity (${usd(fdv)} vs ${usd(totalLiq)})`, [top.evidenceId, ...poolEv.filter((e) => e !== top.evidenceId)], { fdvUsd: fdv, liquidityUsd: totalLiq }));
    }
  }

  // --- gt_score
  {
    const g = status('info');
    const score = s.info?.gtScore ?? null;
    if (g !== 'go' || !s.info || score === null) out.push(miss('gt_score', g === 'go' ? 'unavailable' : g, 'GeckoTerminal score'));
    else out.push(ok('gt_score', below(score, 50, 30), score, `GeckoTerminal score is ${num(score)} out of 100`, [s.info.evidenceId], { max: 100 }));
  }

  // --- holder_trend
  {
    const g = status('holdersHistory');
    const pts = [...(s.holdersHistory?.items ?? [])].sort((a, b) => a.t - b.t);
    if (g !== 'go' || !s.holdersHistory || pts.length < 2 || pts[0].count <= 0) out.push(miss('holder_trend', g === 'go' ? 'unavailable' : g, 'Holder trend'));
    else {
      const a = pts[0];
      const b = pts[pts.length - 1];
      const decline = ((a.count - b.count) / a.count) * 100;
      const days = (b.t - a.t) / 86_400_000;
      const sev: Severity = decline >= 25 ? 'high' : decline >= 10 ? 'medium' : 'none';
      const verb = decline > 0 ? `fell ${num(decline)}%` : `changed by +${num(-decline)}%`;
      out.push(ok('holder_trend', sev, decline, `Holder count ${verb} over ${plural(days, 'day')} (${num(a.count, 0)} to ${num(b.count, 0)})`, [s.holdersHistory.evidenceId], { days, from: a.count, to: b.count, pct: Math.abs(decline) }));
    }
  }

  // --- dev_holding
  {
    const g = status('info');
    const pct = s.developer?.holdingPct ?? null;
    if (g !== 'go' || !s.info || pct === null) out.push(miss('dev_holding', g === 'go' ? 'unavailable' : g, 'Developer holding'));
    else out.push(ok('dev_holding', above(pct, 5, 20), pct, `Developer wallet holds ${num(pct)}% of supply`, [s.info.evidenceId]));
  }

  // --- lp_locked
  {
    const g = status('poolDetails');
    const pct = s.poolDetails?.lockedLiquidityPct ?? null;
    if (g !== 'go' || !s.poolDetails || pct === null) out.push(miss('lp_locked', g === 'go' ? 'unavailable' : g, 'Locked liquidity'));
    else out.push(ok('lp_locked', below(pct, 50), pct, `${num(pct)}% of liquidity is locked`, [s.poolDetails.evidenceId]));
  }

  return out;
}
