import { isAddress } from '@solana/kit';
import { z } from 'zod';
import { guard, json } from '@/lib/auth/request';
import { getSessionWallet } from '@/lib/auth/session';
import { quickCheck } from '@/lib/wallet-scan';

const body = z.object({ address: z.string().refine(isAddress) });

// Free quick check: no AI, no quota. Scans the session wallet, else the posted address.
export async function POST(req: Request) {
  const g = await guard(req, 'scan', 5);
  if ('error' in g) return g.error;

  // the scan is anonymous: a session problem (e.g. no SESSION_SECRET in dev) falls back to the posted address
  let wallet = await getSessionWallet().catch(() => null);
  if (!wallet) {
    const parsed = body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: 'invalid address' }, 400);
    wallet = parsed.data.address;
  }
  try {
    const { items, truncated } = await quickCheck(wallet);
    return json({ wallet, items, truncated, quick: true });
  } catch (err) {
    console.error('[api/scan]', err instanceof Error ? err.message : '');
    return json({ error: 'upstream error' }, 502);
  }
}
