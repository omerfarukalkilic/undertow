import 'server-only';
import type { Change } from '@/lib/revisit/diff';
import type { KV } from '@/lib/store/kv';

// Watchlist, per-mint baseline and inbox records. Per-wallet JSON values (KV has get/set/del only).

export const WATCH_LIMITS = { free: 3, pro: 12 } as const;
export type Plan = keyof typeof WATCH_LIMITS;
const WATCH_TTL_SEC = 90 * 86_400; // refreshed on every write: a list unused for 90 days goes away
export const INBOX_MAX = 50;
export const INBOX_TTL_SEC = 14 * 86_400;
const INDEX_KEY = 'watch:wallets';
const INDEX_MAX = 5_000;

export interface WatchEntry {
  mint: string;
  name: string | null;
  symbol: string | null;
  addedAt: string;
}
export interface WatchList {
  mints: WatchEntry[];
}

export interface InboxItem {
  id: string;
  mint: string;
  name: string | null;
  symbol: string | null;
  at: string; // when the check found it
  since: string; // the earlier check it was compared with
  changes: Change[];
}
export interface Inbox {
  items: InboxItem[]; // newest first
  readAt?: string;
}

const listKey = (wallet: string) => `watch:${wallet}`;
const inboxKey = (wallet: string) => `inbox:${wallet}`;

export async function getWatch(kv: KV, wallet: string): Promise<WatchList> {
  return (await kv.get<WatchList>(listKey(wallet))) ?? { mints: [] };
}

/** Wallets with a list, for the daily check. Best effort: a lost concurrent write is healed by healIndex. */
export async function watchedWallets(kv: KV): Promise<string[]> {
  return (await kv.get<string[]>(INDEX_KEY)) ?? [];
}

/** Keep `wallet` in the index while it has a list (called on every list read and write). */
export async function healIndex(kv: KV, wallet: string, hasList: boolean): Promise<void> {
  const idx = await watchedWallets(kv);
  const has = idx.includes(wallet);
  if (has === hasList) return;
  const next = hasList ? [...idx, wallet].slice(-INDEX_MAX) : idx.filter((w) => w !== wallet);
  await kv.set(INDEX_KEY, next);
}

export type AddOutcome = { ok: true; list: WatchList } | { ok: false; error: 'limit'; limit: number };

/** Add a token (no-op when already watched); refused past the plan's limit. */
export async function addWatch(kv: KV, wallet: string, plan: Plan, entry: Omit<WatchEntry, 'addedAt'>, now: number): Promise<AddOutcome> {
  const list = await getWatch(kv, wallet);
  if (list.mints.some((m) => m.mint === entry.mint)) return { ok: true, list };
  const limit = WATCH_LIMITS[plan];
  if (list.mints.length >= limit) return { ok: false, error: 'limit', limit };
  const next = { mints: [...list.mints, { ...entry, addedAt: new Date(now).toISOString() }] };
  await kv.set(listKey(wallet), next, { ttlSec: WATCH_TTL_SEC });
  await healIndex(kv, wallet, true);
  return { ok: true, list: next };
}

export async function removeWatch(kv: KV, wallet: string, mint: string): Promise<WatchList> {
  const list = await getWatch(kv, wallet);
  const next = { mints: list.mints.filter((m) => m.mint !== mint) };
  if (next.mints.length === list.mints.length) return list;
  if (next.mints.length) await kv.set(listKey(wallet), next, { ttlSec: WATCH_TTL_SEC });
  else await kv.del(listKey(wallet));
  await kv.del(baseKey(wallet, mint));
  await healIndex(kv, wallet, next.mints.length > 0);
  return next;
}

export const baseKey = (wallet: string, mint: string) => `watchbase:${wallet}:${mint}`;

export async function getInbox(kv: KV, wallet: string): Promise<Inbox> {
  return (await kv.get<Inbox>(inboxKey(wallet))) ?? { items: [] };
}

export async function pushInbox(kv: KV, wallet: string, items: InboxItem[]): Promise<void> {
  if (!items.length) return;
  const cur = await getInbox(kv, wallet);
  await kv.set(inboxKey(wallet), { ...cur, items: [...items, ...cur.items].slice(0, INBOX_MAX) } satisfies Inbox, { ttlSec: INBOX_TTL_SEC });
}

export async function markInboxRead(kv: KV, wallet: string, now: number): Promise<void> {
  const cur = await getInbox(kv, wallet);
  if (!cur.items.length) return;
  await kv.set(inboxKey(wallet), { ...cur, readAt: new Date(now).toISOString() } satisfies Inbox, { ttlSec: INBOX_TTL_SEC });
}

export const unreadCount = (inbox: Inbox) => inbox.items.filter((i) => !inbox.readAt || i.at > inbox.readAt).length;
