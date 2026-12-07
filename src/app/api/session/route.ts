import { guard, json } from '@/lib/auth/request';
import { getSessionWallet } from '@/lib/auth/session';
import { getKV } from '@/lib/store/kv';
import { getPlan, QUOTA_LIMITS } from '@/lib/store/limits';
import { getInbox, getWatch, healIndex, unreadCount } from '@/lib/watch/store';

/** The signed-in wallet with its plan, daily analysis limit and unread watchlist changes; 401 when signed out. Source of truth for the UI. */
export async function GET(req: Request) {
  const g = await guard(req, 'session', 60, 'session');
  if ('error' in g) return g.error;

  const wallet = await getSessionWallet();
  if (!wallet) return json({ error: 'unauthorized' }, 401);

  try {
    const kv = getKV();
    const { plan, proUntil } = await getPlan(kv, wallet);
    // Pro: watchlist changes found by the daily check and not yet seen (the header badge)
    const unread = plan === 'pro' ? unreadCount(await getInbox(kv, wallet)) : 0;
    const watching = (await getWatch(kv, wallet)).mints.map((m) => m.mint);
    // a pass granted or renewed elsewhere: make sure the list is in the daily check (an idempotent set add)
    if (plan === 'pro' && watching.length) await healIndex(kv, wallet, true).catch(() => {});
    return json({ wallet, plan, ...(proUntil ? { proUntil } : {}), limit: QUOTA_LIMITS[plan], unread, watching });
  } catch (err) {
    console.error('[api/session]', err instanceof Error ? err.message : '');
    return json({ error: 'internal error' }, 500);
  }
}
