import 'server-only';
import { computeSignals } from '@/lib/analyze';
import { mapLimit } from '@/lib/map-limit';
import { type Baseline, type Change, diffBaselines, type ShownLevel, toBaseline } from '@/lib/revisit/diff';
import type { KV } from '@/lib/store/kv';
import { FetchBudgetError } from './budget';
import { recordsForChanges, recordsForCheck, type SavedRecord } from './records';
import { baseKey, getWatch, type InboxItem, pushInbox, type WatchEntry } from './store';

// The watchlist check: code-only signals per token (collect + rules, no LLM), compared with the wallet's previous
// check of that token. Only meaningful changes reach the inbox, each one once.

export const CHECK_TTL_SEC = 15 * 60; // one check per token per 15 minutes, shared by every wallet watching it
const BASE_TTL_SEC = 90 * 86_400;
const CONCURRENCY = 3;

export interface MintCheck {
  baseline: Baseline;
  name: string | null;
  symbol: string | null;
  /** evidence of each event and signal at this check, cut to size (records.ts) */
  records?: Record<string, SavedRecord[]>;
}
type Compute = typeof computeSignals;
export interface CheckDeps {
  compute?: Compute;
  now?: () => number;
  /** asked before fetching a token that is not cached; false throws FetchBudgetError (budget.ts) */
  allow?: (mint: string) => Promise<boolean>;
}

const snapKey = (mint: string) => `watchsnap:${mint}`;

export async function cachedCheck(kv: KV, mint: string): Promise<MintCheck | null> {
  return kv.get<MintCheck>(snapKey(mint));
}

/** The token's current baseline: cached for CHECK_TTL_SEC, else computed (throws on an upstream failure). */
export async function checkMint(kv: KV, mint: string, deps: CheckDeps = {}): Promise<MintCheck> {
  const hit = await cachedCheck(kv, mint);
  if (hit) return hit;
  if (deps.allow && !(await deps.allow(mint))) throw new FetchBudgetError();
  const now = (deps.now ?? Date.now)();
  const p = await (deps.compute ?? computeSignals)(mint, undefined, now);
  const baseline = toBaseline({ generatedAt: new Date(now).toISOString(), level: p.level, signals: p.signals, timeline: p.events });
  const check: MintCheck = {
    baseline,
    name: p.snapshot.name,
    symbol: p.snapshot.symbol,
    records: recordsForCheck(baseline.events, baseline.signals as Record<string, { evidence: string[] }>, (id) => p.store?.get(id)),
  };
  await kv.set(snapKey(mint), check, { ttlSec: CHECK_TTL_SEC });
  return check;
}

const NOTIFY_EVENTS = new Set(['large_sell', 'dev_sell', 'liquidity_drop']);
const HIGH = new Set(['high', 'critical']);

/**
 * Worth a notification (first version, three kinds): the rated level went up; a signal got worse and is now high or
 * critical; a new large sell, developer sell or liquidity drop. Anything else stays on the report's own card.
 */
export function meaningful(c: Change): boolean {
  if (c.kind === 'level') return c.worse && c.from !== 'Not rated' && c.to !== 'Not rated';
  if (c.kind === 'signal') return c.worse && HIGH.has(c.to);
  return NOTIFY_EVENTS.has(c.event.kind);
}

/**
 * A wallet's stored baseline for one token: what the next check is compared with. `shown` is what this check showed
 * (the watchlist's level column); `level` and `signals` keep the last rated level and the last checked severity of
 * anything this check could not see, so a rise that passes through "Not rated" is still a rise.
 */
export type WatchBase = Baseline & { shown?: ShownLevel };

/** The comparison basis to store after `cur`: missing data carries the previous value forward, never resets it. */
export function carryForward(prev: WatchBase | null, cur: Baseline): WatchBase {
  if (!prev) return { ...cur, shown: cur.level };
  const level = cur.level === 'Not rated' ? prev.level : cur.level;
  return { ...cur, level, signals: { ...prev.signals, ...cur.signals }, shown: cur.level };
}

interface Compared {
  item: InboxItem | null;
  /** the baseline to store once the item is safely in the inbox; null when this check was already compared */
  advance: { key: string; cur: WatchBase } | null;
}

/** Compare the token's current check with this wallet's previous one. Writes nothing: see commit(). */
async function compareMint(kv: KV, wallet: string, entry: WatchEntry, deps: CheckDeps): Promise<Compared> {
  const check = await checkMint(kv, entry.mint, deps);
  const cur = check.baseline;
  const key = baseKey(wallet, entry.mint);
  const prev = await kv.get<WatchBase>(key);
  if (prev?.at === cur.at) return { item: null, advance: null }; // this check was already compared
  const changes = prev ? diffBaselines(prev, cur).filter(meaningful) : [];
  const item = changes.length
    ? {
        id: `${entry.mint}:${cur.at}`,
        mint: entry.mint,
        name: check.name ?? entry.name,
        symbol: check.symbol ?? entry.symbol,
        at: cur.at,
        since: prev!.at,
        changes,
        records: recordsForChanges(changes, check.records),
      }
    : null;
  return { item, advance: { key, cur: carryForward(prev, cur) } };
}

/**
 * Inbox first, baselines second: if the inbox write fails, nothing advances and the next check finds the same
 * changes again. If a baseline write fails after the inbox write, the retry produces the same item id, which the
 * inbox ignores, so a change is never lost and never shown twice.
 */
async function commit(kv: KV, wallet: string, done: Compared[], now: number): Promise<void> {
  await pushInbox(kv, wallet, done.flatMap((d) => (d.item ? [d.item] : [])), now);
  const advance = done.flatMap((d) => (d.advance ? [d.advance] : []));
  if (!advance.length) return;
  // a token removed while it was being checked: do not write its baseline back (re-adding it starts fresh)
  const still = new Set((await getWatch(kv, wallet)).mints.map((m) => baseKey(wallet, m.mint)));
  for (const a of advance) if (still.has(a.key)) await kv.set(a.key, a.cur, { ttlSec: BASE_TTL_SEC });
}

/** Check one watched token for one wallet; the first check only sets the baseline. */
export async function refreshMint(kv: KV, wallet: string, entry: WatchEntry, deps: CheckDeps = {}): Promise<InboxItem | null> {
  const c = await compareMint(kv, wallet, entry, deps);
  await commit(kv, wallet, [c], (deps.now ?? Date.now)());
  return c.item;
}

export interface RefreshSummary {
  checked: number;
  failed: number;
  notified: number;
}

/**
 * Check the wallet's watched tokens (`only` limits it to some mints) and push meaningful changes to its inbox.
 * A token whose data could not be fetched is counted as failed and left for the next check. An inbox write failure
 * throws, with no baseline advanced.
 */
export async function refreshWallet(kv: KV, wallet: string, deps: CheckDeps & { only?: ReadonlySet<string> } = {}): Promise<RefreshSummary> {
  const { mints } = await getWatch(kv, wallet);
  const entries = deps.only ? mints.filter((m) => deps.only!.has(m.mint)) : mints;
  const res = await mapLimit(entries, CONCURRENCY, (e) => compareMint(kv, wallet, e, deps));
  const done = res.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  const failed = res.filter((r) => r.status === 'rejected');
  for (const r of failed) console.error('[watch] check failed', r.reason instanceof Error ? r.reason.message : '');
  await commit(kv, wallet, done, (deps.now ?? Date.now)());
  return { checked: done.length, failed: failed.length, notified: done.filter((d) => d.item).length };
}

export { CONCURRENCY as CHECK_CONCURRENCY };
