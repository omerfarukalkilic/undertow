import { guard, json } from '@/lib/auth/request';
import { getSessionWallet } from '@/lib/auth/session';
import { createPaymentIntent, paymentConfig } from '@/lib/solana/payment';
import { getKV } from '@/lib/store/kv';

/** Issue a single-use payment reference for the session wallet (30 min). No body. */
export async function POST(req: Request) {
  const g = await guard(req, 'pro', 10, 'session');
  if ('error' in g) return g.error;

  const wallet = await getSessionWallet();
  if (!wallet) return json({ error: 'unauthorized' }, 401);

  const config = paymentConfig();
  if (!config) return json({ error: 'payments_unavailable' }, 503);

  try {
    return json(await createPaymentIntent(getKV(), wallet, config));
  } catch (err) {
    console.error('[api/pro/intent]', err instanceof Error ? err.message : '');
    return json({ error: 'internal error' }, 500);
  }
}
