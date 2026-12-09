import 'server-only';
import { readCachedAnalysis } from '@/lib/analyze';
import { checkCoverage } from '@/lib/report-state';
import type { RiskLevel } from '@/lib/signals/types';
import { levelWhy, type LevelWhy } from '@/lib/signals/level';
import { getKV, type KV } from '@/lib/store/kv';
import { mapLimit } from '@/lib/map-limit';
import { quickResults, type QuickResult } from '@/lib/wallet-scan';

/*
 * The risk column of a market list. A cached full analysis wins: it is the level the token page shows. Otherwise the
 * quick check, which reads only authorities and market data. Its level can only go up as more signals are read
 * (computeLevel takes the most severe), so a quick Medium or higher is a floor, and a quick Low is not a rating:
 * holders, trades and price history were never looked at.
 */
export type MarketRisk = { kind: 'full'; level: RiskLevel | null; at?: string; why?: Pick<LevelWhy, 'rule' | 'drivers'> } | { kind: 'quick'; item: QuickResult };

// Markets and the home list share one cached column per list, so a page view is one KV read, not ~40
const RISK_TTL_SEC = 60;
type Stored = { mints: string[]; entries: Array<[string, MarketRisk]> };

export async function marketRisk(mints: string[], deps: { kv?: KV; cacheKey?: string } = {}): Promise<Map<string, MarketRisk>> {
  const kv = deps.kv ?? getKV();
  const key = deps.cacheKey ? `markets:${deps.cacheKey}` : null;
  if (key) {
    const hit = await kv.get<Stored>(key).catch(() => null);
    // the list changes every minute too: reuse only when it is for the same tokens
    if (hit && hit.mints.join() === mints.join()) return new Map(hit.entries);
  }
  const out = await resolve(mints, kv);
  // a failed quick check is not worth a minute of "Check failed"
  if (key && ![...out.values()].some((r) => r.kind === 'quick' && r.item.error)) {
    await kv.set(key, { mints, entries: [...out] } satisfies Stored, { ttlSec: RISK_TTL_SEC }).catch(() => {});
  }
  return out;
}

async function resolve(mints: string[], kv: KV): Promise<Map<string, MarketRisk>> {
  const out = new Map<string, MarketRisk>();
  const full = await mapLimit(mints, 10, (m) => readCachedAnalysis(m, kv).catch(() => null));
  const rest: string[] = [];
  mints.forEach((m, i) => {
    const r = full[i].status === 'fulfilled' ? full[i].value : null;
    if (r) {
      const rated = checkCoverage(r.signals).rated;
      // the reason is shown only when it gives the same level as the stored report (it always should)
      const w = rated ? levelWhy(r.signals) : null;
      const why = w && w.level === r.level ? w : null;
      out.set(m, { kind: 'full', level: rated ? r.level : null, at: r.generatedAt, ...(why ? { why: { rule: why.rule, drivers: why.drivers } } : {}) });
    }
    else rest.push(m);
  });
  if (rest.length) {
    const quick = await quickResults(rest, { kv });
    for (const [m, item] of quick) out.set(m, { kind: 'quick', item });
  }
  return out;
}
