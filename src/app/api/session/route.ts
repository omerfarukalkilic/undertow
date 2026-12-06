import { guard, json } from '@/lib/auth/request';
import { getSessionWallet } from '@/lib/auth/session';
import { getKV } from '@/lib/store/kv';
import { getPlan, QUOTA_LIMITS } from '@/lib/store/limits';

/** The signed-in wallet with its plan and daily analysis limit; 401 when signed out. Source of truth for the UI. */
export async function GET(req: Request) {
  const g = await guard(req, 'session', 60, 'session');
  if ('error' in g) return g.error;

  const wallet = await getSessionWallet();
  if (!wallet) return json({ error: 'unauthorized' }, 401);

  try {
    const { plan, proUntil } = await getPlan(getKV(), wallet);
    return json({ wallet, plan, ...(proUntil ? { proUntil } : {}), limit: QUOTA_LIMITS[plan] });
  } catch (err) {
    console.error('[api/session]', err instanceof Error ? err.message : '');
    return json({ error: 'internal error' }, 500);
  }
}
