import { isAddress } from '@solana/kit';
import { z } from 'zod';
import { analyzeToken, readCachedAnalysis } from '@/lib/analyze';
import { guard, json } from '@/lib/auth/request';
import { getSessionWallet } from '@/lib/auth/session';
import { withRevisit } from '@/lib/revisit/store';
import { getKV } from '@/lib/store/kv';
import { getPlan } from '@/lib/store/limits';

// collect + agent loop can take minutes
export const maxDuration = 300;

const body = z.object({ mint: z.string().refine(isAddress) });

export async function POST(req: Request) {
  const g = await guard(req, 'analyze', 10, 'session');
  if ('error' in g) return g.error;

  const wallet = await getSessionWallet();
  if (!wallet) return json({ error: 'unauthorized' }, 401);

  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: 'invalid request' }, 400);

  try {
    const kv = getKV();
    const { plan } = await getPlan(kv, wallet);
    const out = await analyzeToken(parsed.data.mint, { kv, wallet, plan });
    return out.result ? json(await withRevisit(kv, wallet, out.result), out.status) : json({ error: out.error }, out.status);
  } catch (err) {
    console.error('[api/analyze]', err instanceof Error ? err.message : '');
    return json({ error: 'internal error' }, 500);
  }
}

/**
 * Cache-only read for the token page: never collects, never runs the agent, never touches budget or quota.
 * No session needed (it only serves results already computed). 404 { error: 'not_cached' } when nothing is cached.
 */
export async function GET(req: Request) {
  const g = await guard(req, 'analyze-read', 60);
  if ('error' in g) return g.error;
  const mint = new URL(req.url).searchParams.get('mint') ?? '';
  if (!isAddress(mint)) return json({ error: 'invalid request' }, 400);
  try {
    const kv = getKV();
    const result = await readCachedAnalysis(mint, kv);
    if (!result) return json({ error: 'not_cached' }, 404);
    // signed in: also remember this look and say what changed since the last one (no session is still fine here)
    const wallet = await getSessionWallet().catch(() => null);
    return json(await withRevisit(kv, wallet, result));
  } catch (err) {
    console.error('[api/analyze GET]', err instanceof Error ? err.message : '');
    return json({ error: 'internal error' }, 500);
  }
}
