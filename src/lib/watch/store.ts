import 'server-only';
import type { Change } from '@/lib/revisit/diff';
import type { SavedRecord } from './records';
import type { KV } from '@/lib/store/kv';
import { acquireLock } from '@/lib/store/lock';

// Watchlist, per-mint baseline and inbox records. Per-wallet JSON values (KV has get/set/del only).

export const WATCH_LIMITS = { free: 3, pro: 12 } as const;
export type Plan = keyof typeof WATCH_LIMITS;
const WATCH_TTL_SEC = 90 * 86_400; // refreshed on every write, open and daily check: a list unused for 90 days goes away
export const INBOX_MAX = 50;
export const INBOX_TTL_SEC = 14 * 86_400;
// a Redis set (new key: never the JSON array an earlier build wrote)
const INDEX_KEY = 'watch:pro';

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
  at: string; // the check's data time
  /** when it reached the inbox: what "unread" compares (the check's data can be older than the user's last visit) */
  notifiedAt?: string;
  since: string; // the earlier check it was compared with
  changes: Change[];
  /** the records each change was detected from, as they were at that check (keyed by changeKey) */
  records?: Record<string, SavedRecord[]>;
}
export interface Inbox {
  items: InboxItem[]; // newest first
  readAt?: string; // kept in its own key (readKey); only read here from values written before that
}

const listKey = (wallet: string) => `watch:${wallet}`;
const inboxKey = (wallet: string) => `inbox:${wallet}`;
// separate from the items, so marking read never writes back (and loses) items pushed meanwhile
const readKey = (wallet: string) => `inboxread:${wallet}`;
const lockInbox = (kv: KV, wallet: string) => acquireLock(kv, `inboxlock:${wallet}`, LOCK_TTL_SEC);

export async function getWatch(kv: KV, wallet: string): Promise<WatchList> {
  return (await kv.get<WatchList>(listKey(wallet))) ?? { mints: [] };
}

/** Keep a list that is in use: its owner opened it, or the daily check covers it (an active Pro pass). */
export async function touchWatch(kv: KV, wallet: string): Promise<void> {
  await kv.expire(listKey(wallet), WATCH_TTL_SEC);
}

/**
 * Pro wallets with a list: the daily check's work list. Pro only, so free sign-ins cannot grow it, and nothing is
 * ever dropped for size (Pro needs a payment, which bounds it). A Redis set: adds and removes are atomic.
 */
export async function watchedWallets(kv: KV): Promise<string[]> {
  return kv.smembers(INDEX_KEY);
}

/** Keep `wallet` in the index exactly while `include` (a Pro wallet with a list). Idempotent. */
export async function healIndex(kv: KV, wallet: string, include: boolean): Promise<void> {
  if (include) await kv.sadd(INDEX_KEY, wallet);
  else await kv.srem(INDEX_KEY, wallet);
}

/** After a Pro grant or any sign of an active pass: an existing list joins the daily check right away. Never throws. */
export async function joinDailyCheck(kv: KV, wallet: string): Promise<void> {
  try {
    if ((await getWatch(kv, wallet)).mints.length) await healIndex(kv, wallet, true);
  } catch (err) {
    console.error('[watch] index update failed', err instanceof Error ? err.message : '');
  }
}

// the list is one JSON value: add and remove read-modify-write it under a per-wallet lock, limit check included
const LOCK_TTL_SEC = 10;
const lockList = (kv: KV, wallet: string) => acquireLock(kv, `watchlock:${wallet}`, LOCK_TTL_SEC);

async function locked<T>(kv: KV, wallet: string, fn: () => Promise<T>): Promise<T | 'busy'> {
  const release = await lockList(kv, wallet);
  if (!release) return 'busy';
  try {
    return await fn();
  } finally {
    await release();
  }
}

export type AddOutcome = { ok: true; list: WatchList } | { ok: false; error: 'limit'; limit: number } | { ok: false; error: 'busy' };

/** Add a token (no-op when already watched); refused past the plan's limit, or 'busy' when another edit holds the list. */
export async function addWatch(kv: KV, wallet: string, plan: Plan, entry: Omit<WatchEntry, 'addedAt'>, now: number): Promise<AddOutcome> {
  const out = await locked(kv, wallet, async (): Promise<AddOutcome> => {
    const list = await getWatch(kv, wallet);
    if (list.mints.some((m) => m.mint === entry.mint)) return { ok: true, list };
    const limit = WATCH_LIMITS[plan];
    if (list.mints.length >= limit) return { ok: false, error: 'limit', limit };
    const next = { mints: [...list.mints, { ...entry, addedAt: new Date(now).toISOString() }] };
    await kv.set(listKey(wallet), next, { ttlSec: WATCH_TTL_SEC });
    return { ok: true, list: next };
  });
  if (out === 'busy') return { ok: false, error: 'busy' };
  if (out.ok) await healIndex(kv, wallet, plan === 'pro');
  return out;
}

/** Fill in a watched token's name and symbol once a check has them; nothing when it was removed meanwhile. */
export async function nameWatch(kv: KV, wallet: string, mint: string, name: string | null, symbol: string | null): Promise<void> {
  await locked(kv, wallet, async () => {
    const list = await getWatch(kv, wallet);
    if (!list.mints.some((m) => m.mint === mint)) return;
    const next = { mints: list.mints.map((m) => (m.mint === mint ? { ...m, name: m.name ?? name, symbol: m.symbol ?? symbol } : m)) };
    await kv.set(listKey(wallet), next, { ttlSec: WATCH_TTL_SEC });
  });
}

/** Remove a token; 'busy' when another edit holds the list. */
export async function removeWatch(kv: KV, wallet: string, mint: string): Promise<WatchList | 'busy'> {
  const out = await locked(kv, wallet, async () => {
    const list = await getWatch(kv, wallet);
    const next = { mints: list.mints.filter((m) => m.mint !== mint) };
    if (next.mints.length === list.mints.length) return list;
    if (next.mints.length) await kv.set(listKey(wallet), next, { ttlSec: WATCH_TTL_SEC });
    else await kv.del(listKey(wallet));
    await kv.del(baseKey(wallet, mint));
    return next;
  });
  if (out !== 'busy' && !out.mints.length) await healIndex(kv, wallet, false);
  return out;
}

export const baseKey = (wallet: string, mint: string) => `watchbase:${wallet}:${mint}`;

export async function getInbox(kv: KV, wallet: string): Promise<Inbox> {
  const [inbox, readAt] = await Promise.all([kv.get<Inbox>(inboxKey(wallet)), kv.get<string>(readKey(wallet))]);
  const items = inbox?.items ?? [];
  const read = readAt ?? inbox?.readAt;
  return read ? { items, readAt: read } : { items };
}

export class InboxBusyError extends Error {
  constructor() {
    super('inbox busy');
  }
}

/**
 * Add items, newest first, under a per-wallet lock (the daily job and Check now can push at once). Throws when the
 * lock cannot be taken, so the caller does not advance its baselines and the next check finds the changes again.
 */
export async function pushInbox(kv: KV, wallet: string, items: InboxItem[], now: number = Date.now()): Promise<void> {
  if (!items.length) return;
  const release = await lockInbox(kv, wallet);
  if (!release) throw new InboxBusyError();
  try {
    const cur = (await kv.get<Inbox>(inboxKey(wallet))) ?? { items: [] };
    // an item retried after a failed baseline write keeps its id: never shown twice
    const have = new Set(cur.items.map((i) => i.id));
    const notifiedAt = new Date(now).toISOString();
    const fresh = items.filter((i) => !have.has(i.id)).map((i) => ({ ...i, notifiedAt }));
    if (!fresh.length) return;
    await kv.set(inboxKey(wallet), { ...cur, items: [...fresh, ...cur.items].slice(0, INBOX_MAX) } satisfies Inbox, { ttlSec: INBOX_TTL_SEC });
    // the read marker lives as long as the items it covers, or read items would count as unread again
    await kv.expire(readKey(wallet), INBOX_TTL_SEC);
  } finally {
    await release();
  }
}

export async function markInboxRead(kv: KV, wallet: string, now: number): Promise<void> {
  await kv.set(readKey(wallet), new Date(now).toISOString(), { ttlSec: INBOX_TTL_SEC });
}

export const unreadCount = (inbox: Inbox) => inbox.items.filter((i) => !inbox.readAt || (i.notifiedAt ?? i.at) > inbox.readAt).length;
