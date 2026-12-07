import { isAddress } from '@solana/kit';
import { z } from 'zod';
import { guard, json } from '@/lib/auth/request';
import { getSessionWallet } from '@/lib/auth/session';
import { getKV } from '@/lib/store/kv';
import { CHECK_TTL_SEC, refreshWallet } from '@/lib/watch/check';
import { getWatch } from '@/lib/watch/store';

export const maxDuration = 60;

const body = z.object({ mint: z.string().refine(isAddress) });

/** "Check now" for one watched token: once per token per 15 minutes per wallet (the shared check lasts as long). */
export async function POST(req: Request) {
  const g = await guard(req, 'watch-check', 10, 'session');
  if ('error' in g) return g.error;
  const wallet = await getSessionWallet();
  if (!wallet) return json({ error: 'unauthorized' }, 401);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: 'invalid request' }, 400);
  const { mint } = parsed.data;
  try {
    const kv = getKV();
    if (!(await getWatch(kv, wallet)).mints.some((m) => m.mint === mint)) return json({ error: 'not_watched' }, 404);
    if (!(await kv.set(`watchcheck:${wallet}:${mint}`, 1, { ttlSec: CHECK_TTL_SEC, nx: true }))) return json({ error: 'too many requests' }, 429);
    const r = await refreshWallet(kv, wallet, { only: new Set([mint]) });
    return r.failed ? json({ error: 'upstream' }, 502) : json(r);
  } catch (err) {
    console.error('[api/watch/check]', err instanceof Error ? err.message : '');
    return json({ error: 'internal error' }, 500);
  }
}
