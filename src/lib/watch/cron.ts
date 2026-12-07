import 'server-only';
import { mapLimit } from '@/lib/map-limit';
import type { KV } from '@/lib/store/kv';
import { getPlan } from '@/lib/store/limits';
import { CHECK_CONCURRENCY, type CheckDeps, checkMint, refreshWallet } from './check';
import { getWatch, healIndex, touchWatch, watchedWallets } from './store';

// a run must fit the route's 300 s: about 3 concurrent checks of a few seconds each
export const MAX_MINTS_PER_RUN = 60;

const CURSOR_KEY = 'watch:cursor';

/**
 * Up to `cap` mints in a fixed (sorted) order, starting after `cursor` (the last mint the previous run checked) and
 * wrapping around. Over ceil(n / cap) runs every mint is checked; a mint added or removed only shifts the window.
 */
export function nextBatch(mints: string[], cursor: string | null, cap: number): string[] {
  const all = [...mints].sort();
  if (all.length <= cap) return all;
  const start = cursor === null ? 0 : all.findIndex((m) => m > cursor);
  const from = start < 0 ? 0 : start;
  return [...all.slice(from), ...all.slice(0, from)].slice(0, cap);
}

export interface CronSummary {
  wallets: number;
  failedWallets: number;
  mints: number;
  skippedMints: number;
  failedMints: number;
  notified: number;
}

/**
 * The daily check for Pro wallets: each watched token is checked once (shared across wallets, capped per run and
 * continued from the previous run's cursor), then every Pro wallet is compared against those checks. Free lists are
 * checked when their owner opens them.
 */
export async function runDailyCheck(kv: KV, deps: CheckDeps & { maxMints?: number } = {}): Promise<CronSummary> {
  const now = deps.now ?? Date.now;
  const pro: string[] = [];
  const mints = new Set<string>();
  for (const wallet of await watchedWallets(kv)) {
    const list = await getWatch(kv, wallet);
    if (!list.mints.length) {
      await healIndex(kv, wallet, false);
      continue;
    }
    if ((await getPlan(kv, wallet, now)).plan !== 'pro') {
      await healIndex(kv, wallet, false); // Pro ended: checked on open like any Free list
      continue;
    }
    await touchWatch(kv, wallet); // relied on by an active pass: never expires while Pro lasts
    pro.push(wallet);
    for (const m of list.mints) mints.add(m.mint);
  }
  const cap = deps.maxMints ?? MAX_MINTS_PER_RUN;
  const todo = nextBatch([...mints], await kv.get<string>(CURSOR_KEY), cap);
  // where the next run continues: no token waits behind the same 60 forever
  if (todo.length) await kv.set(CURSOR_KEY, todo[todo.length - 1]);
  const res = await mapLimit(todo, CHECK_CONCURRENCY, (m) => checkMint(kv, m, deps));
  const ok = new Set(todo.filter((_, i) => res[i].status === 'fulfilled'));
  let notified = 0;
  let failedWallets = 0;
  for (const wallet of pro) {
    // one wallet's inbox write failing must not stop the others; its baselines did not advance, so it retries tomorrow
    try {
      notified += (await refreshWallet(kv, wallet, { ...deps, only: ok })).notified;
    } catch (err) {
      failedWallets += 1;
      console.error('[watch] wallet refresh failed', err instanceof Error ? err.message : '');
    }
  }
  return { wallets: pro.length, failedWallets, mints: ok.size, skippedMints: mints.size - todo.length, failedMints: todo.length - ok.size, notified };
}
