import { z } from 'zod';
import { guard, json } from '@/lib/auth/request';
import { getSessionWallet } from '@/lib/auth/session';
import { shortAddress } from '@/lib/format';

const body = z.object({ id: z.string().min(1).max(120), useful: z.boolean() });

/** "Was this worth knowing?" on an inbox item: one log line, the watchlist's success measure. */
export async function POST(req: Request) {
  const g = await guard(req, 'inbox-feedback', 30, 'session');
  if ('error' in g) return g.error;
  const wallet = await getSessionWallet();
  if (!wallet) return json({ error: 'unauthorized' }, 401);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: 'invalid request' }, 400);
  console.log(JSON.stringify({ evt: 'inbox_feedback', id: parsed.data.id, useful: parsed.data.useful, wallet: shortAddress(wallet) }));
  return json({ ok: true });
}
