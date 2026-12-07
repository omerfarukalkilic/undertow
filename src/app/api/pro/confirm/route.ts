import { z } from 'zod';
import { guard, json } from '@/lib/auth/request';
import { getSessionWallet } from '@/lib/auth/session';
import { UpstreamError } from '@/lib/http';
import { confirmPayment, isSignatureString, paymentConfig, paymentRpc, type PaymentError } from '@/lib/solana/payment';
import { getKV } from '@/lib/store/kv';
import { joinDailyCheck } from '@/lib/watch/store';

const body = z.object({ signature: z.string().refine(isSignatureString) });

// not_found (confirmation can lag) and busy (another grant for this wallet in progress) are retryable;
// the rest are final verdicts.
const STATUS: Partial<Record<PaymentError, number>> = { not_found: 404, replayed: 409, busy: 503 };

/** Verify the USDC payment in `signature` on-chain and grant Pro to the session wallet. */
export async function POST(req: Request) {
  const g = await guard(req, 'pro', 10, 'session');
  if ('error' in g) return g.error;

  const wallet = await getSessionWallet();
  if (!wallet) return json({ error: 'unauthorized' }, 401);

  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: 'invalid request' }, 400);

  const config = paymentConfig();
  if (!config) return json({ error: 'payments_unavailable' }, 503);

  try {
    const kv = getKV();
    const r = await confirmPayment(kv, { wallet, signature: parsed.data.signature, config, rpc: paymentRpc(config) });
    if (r.ok) await joinDailyCheck(kv, wallet); // a watchlist made on Free is checked daily from now on
    return r.ok ? json({ ok: true, proUntil: r.proUntil }) : json({ error: r.error }, STATUS[r.error] ?? 422);
  } catch (err) {
    console.error('[api/pro/confirm]', err instanceof Error ? err.message : '');
    if (err instanceof UpstreamError) return json({ error: 'upstream' }, 502);
    return json({ error: 'internal error' }, 500);
  }
}
