import 'server-only';
import type { AnalysisResult } from '@/lib/analyze';
import type { KV } from '@/lib/store/kv';
import { type Baseline, diffBaselines, type Revisit, toBaseline } from './diff';

export const SEEN_TTL_SEC = 30 * 86_400;
// a newer result replaces the one compared against only after this long, so a re-run or refresh within the hour
// keeps showing the same "since you last looked" changes
export const ROTATE_MS = 3_600_000;

export interface SeenRecord {
  prev?: Baseline;
  last: Baseline;
  /** when the current comparison started (the first look, or the last rotation): rotation counts from here */
  from?: string;
}

export const seenKey = (wallet: string, mint: string) => `seen:${wallet}:${mint}`;

const revisitOf = (prev: Baseline | undefined, cur: Baseline): Revisit | null => (prev ? { since: prev.at, changes: diffBaselines(prev, cur) } : null);

/**
 * Remember that `wallet` saw `result` and return what changed since the result it saw before (null on a first look).
 * The record keeps two results: `last` (the newest seen) and `prev` (what the card compares against).
 */
export async function recordView(kv: KV, wallet: string, result: Pick<AnalysisResult, 'mint' | 'generatedAt' | 'level' | 'signals' | 'timeline'>): Promise<Revisit | null> {
  const key = seenKey(wallet, result.mint);
  const rec = await kv.get<SeenRecord>(key);
  const cur = toBaseline(result);
  if (!rec?.last) {
    await kv.set(key, { last: cur, from: cur.at } satisfies SeenRecord, { ttlSec: SEEN_TTL_SEC });
    return null;
  }
  // the same result again, or an older one (a stale cache read): nothing to rotate
  if (!(Date.parse(cur.at) > Date.parse(rec.last.at))) return revisitOf(rec.prev, rec.last.at === cur.at ? cur : rec.last);
  // counted from the start of the current comparison, not from the last look: someone who opens the token every
  // 30 minutes still gets a card each hour (from the last look only, the gap never reached an hour)
  const rotate = Date.parse(cur.at) - Date.parse(rec.from ?? rec.last.at) >= ROTATE_MS;
  const prev = rotate ? rec.last : rec.prev;
  const from = rotate ? cur.at : (rec.from ?? rec.last.at);
  await kv.set(key, { ...(prev ? { prev } : {}), last: cur, from } satisfies SeenRecord, { ttlSec: SEEN_TTL_SEC });
  return revisitOf(prev, cur);
}

/** The result with `revisit` for a signed-in viewer; a KV failure only drops the card, never the result. */
export async function withRevisit(kv: KV, wallet: string | null, result: AnalysisResult): Promise<AnalysisResult> {
  if (!wallet) return result;
  try {
    const revisit = await recordView(kv, wallet, result);
    return revisit ? { ...result, revisit } : result;
  } catch (err) {
    console.error('[revisit]', err instanceof Error ? err.message : '');
    return result;
  }
}
