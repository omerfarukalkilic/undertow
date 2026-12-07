import 'server-only';
import { readCachedAnalysis } from '@/lib/analyze';
import { checkCoverage } from '@/lib/report-state';
import type { RiskLevel } from '@/lib/signals/types';
import { getKV, type KV } from '@/lib/store/kv';
import { mapLimit } from '@/lib/map-limit';
import { quickResults, type QuickResult } from '@/lib/wallet-scan';

/*
 * The risk column of a market list. A cached full analysis wins: it is the level the token page shows. Otherwise the
 * quick check, which reads only authorities and market data. Its level can only go up as more signals are read
 * (computeLevel takes the most severe), so a quick Medium or higher is a floor, and a quick Low is not a rating:
 * holders, trades and price history were never looked at.
 */
export type MarketRisk = { kind: 'full'; level: RiskLevel | null } | { kind: 'quick'; item: QuickResult };

export async function marketRisk(mints: string[], deps: { kv?: KV } = {}): Promise<Map<string, MarketRisk>> {
  const kv = deps.kv ?? getKV();
  const out = new Map<string, MarketRisk>();
  const full = await mapLimit(mints, 10, (m) => readCachedAnalysis(m, kv).catch(() => null));
  const rest: string[] = [];
  mints.forEach((m, i) => {
    const r = full[i].status === 'fulfilled' ? full[i].value : null;
    if (r) out.set(m, { kind: 'full', level: checkCoverage(r.signals).rated ? r.level : null });
    else rest.push(m);
  });
  if (rest.length) {
    const quick = await quickResults(rest, { kv });
    for (const [m, item] of quick) out.set(m, { kind: 'quick', item });
  }
  return out;
}
