import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import type { Baseline } from '@/lib/revisit/diff';
import type { KV } from '@/lib/store/kv';
import { getPlan } from '@/lib/store/limits';
import { cachedCheck, type WatchBase } from './check';
import { baseKey, getInbox, getWatch, healIndex, type InboxItem, markInboxRead, touchWatch, unreadCount, WATCH_LIMITS, type WatchEntry } from './store';

export interface WatchedToken extends WatchEntry {
  level: Baseline['level'] | null; // null until the first check
  checkedAt: string | null;
}
export interface WatchView {
  plan: 'free' | 'pro';
  limit: number;
  tokens: WatchedToken[];
  inbox: { items: InboxItem[]; unread: number };
}

/** The watchlist page's data. Marks the inbox read (the page shows every item). */
export async function watchView(kv: KV, wallet: string, now: number): Promise<WatchView> {
  const [{ plan }, list, inbox] = await Promise.all([getPlan(kv, wallet, () => now), getWatch(kv, wallet), getInbox(kv, wallet)]);
  await healIndex(kv, wallet, plan === 'pro' && list.mints.length > 0);
  if (list.mints.length) await touchWatch(kv, wallet);
  const tokens = await Promise.all(
    list.mints.map(async (m) => {
      const base = await kv.get<WatchBase>(baseKey(wallet, m.mint));
      const fresh = await cachedCheck(kv, m.mint);
      return { ...m, name: m.name ?? fresh?.name ?? null, symbol: m.symbol ?? fresh?.symbol ?? null, level: base ? (base.shown ?? base.level) : null, checkedAt: base?.at ?? null };
    }),
  );
  await markInboxRead(kv, wallet, now);
  return { plan, limit: WATCH_LIMITS[plan], tokens, inbox: { items: inbox.items, unread: unreadCount(inbox) } };
}

/** Constant-time check of the cron route's `Authorization: Bearer <CRON_SECRET>` header. */
export function cronAuthorized(header: string | null, secret: string): boolean {
  const want = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(header ?? '');
  return got.length === want.length && timingSafeEqual(got, want);
}
