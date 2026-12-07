import 'server-only';
import { mapLimit } from '@/lib/map-limit';
import type { KV } from '@/lib/store/kv';
import { getPlan } from '@/lib/store/limits';
import { CHECK_CONCURRENCY, type CheckDeps, checkMint, refreshWallet } from './check';
import { getWatch, healIndex, watchedWallets } from './store';

// a run must fit the route's 300 s: about 3 concurrent checks of a few seconds each
export const MAX_MINTS_PER_RUN = 60;

export interface CronSummary {
  wallets: number;
  mints: number;
  skippedMints: number;
  failedMints: number;
  notified: number;
}

/**
 * The daily check for Pro wallets: each watched token is checked once (shared across wallets, capped per run),
 * then every Pro wallet is compared against those checks. Free lists are checked when their owner opens them.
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
    pro.push(wallet);
    for (const m of list.mints) mints.add(m.mint);
  }
  const cap = deps.maxMints ?? MAX_MINTS_PER_RUN;
  const todo = [...mints].slice(0, cap);
  const res = await mapLimit(todo, CHECK_CONCURRENCY, (m) => checkMint(kv, m, deps));
  const ok = new Set(todo.filter((_, i) => res[i].status === 'fulfilled'));
  let notified = 0;
  for (const wallet of pro) notified += (await refreshWallet(kv, wallet, { ...deps, only: ok })).notified;
  return { wallets: pro.length, mints: ok.size, skippedMints: mints.size - todo.length, failedMints: todo.length - ok.size, notified };
}
