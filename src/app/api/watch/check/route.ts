import { isAddress } from '@solana/kit';
import { z } from 'zod';
import { guard, json } from '@/lib/auth/request';
import { getSessionWallet } from '@/lib/auth/session';
import { getKV } from '@/lib/store/kv';
import { getPlan } from '@/lib/store/limits';
import { FetchBudgetError, walletBudget } from '@/lib/watch/budget';
import { CHECK_TTL_SEC, checkMint, refreshWallet } from '@/lib/watch/check';
import { getWatch } from '@/lib/watch/store';

export const maxDuration = 60;

const body = z.object({ mint: z.string().refine(isAddress) });

/** "Check now" for one watched token: once per token per 15 minutes per wallet (the shared check lasts as long); a failed check does not count. 429 daily_limit past the wallet's daily fetch budget. */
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
    const gate = `watchcheck:${wallet}:${mint}`;
    if (!(await kv.set(gate, 1, { ttlSec: CHECK_TTL_SEC, nx: true }))) return json({ error: 'too many requests' }, 429);
    const { plan } = await getPlan(kv, wallet);
    try {
      await checkMint(kv, mint, { allow: walletBudget(kv, wallet, plan) });
    } catch (err) {
      await kv.del(gate); // nothing was checked: the user may try again
      return err instanceof FetchBudgetError ? json({ error: 'daily_limit' }, 429) : json({ error: 'upstream' }, 502);
    }
    const r = await refreshWallet(kv, wallet, { only: new Set([mint]) }).catch(async (err) => {
      await kv.del(gate); // compared nothing (e.g. the inbox was busy): the user may try again
      throw err;
    });
    if (r.failed) await kv.del(gate);
    return r.failed ? json({ error: 'upstream' }, 502) : json(r);
  } catch (err) {
    console.error('[api/watch/check]', err instanceof Error ? err.message : '');
    return json({ error: 'internal error' }, 500);
  }
}
