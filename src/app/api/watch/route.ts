import { isAddress } from '@solana/kit';
import { z } from 'zod';
import { guard, json } from '@/lib/auth/request';
import { getSessionWallet } from '@/lib/auth/session';
import { getKV } from '@/lib/store/kv';
import { getPlan } from '@/lib/store/limits';
import { watchView } from '@/lib/watch/api';
import { walletBudget } from '@/lib/watch/budget';
import { checkMint, refreshMint, refreshWallet } from '@/lib/watch/check';
import { addWatch, nameWatch, removeWatch } from '@/lib/watch/store';

// a Free list (3 tokens) is checked when it is opened: a few seconds of CoinGecko calls, no LLM
export const maxDuration = 60;

const body = z.object({ mint: z.string().refine(isAddress) });

async function session(req: Request, bucket: string, limit: number): Promise<{ wallet: string } | { error: Response }> {
  const g = await guard(req, bucket, limit, 'session');
  if ('error' in g) return g;
  const wallet = await getSessionWallet();
  return wallet ? { wallet } : { error: json({ error: 'unauthorized' }, 401) };
}

/** Watched tokens with their latest check, and the inbox (marked read). Free lists are re-checked here. */
export async function GET(req: Request) {
  const s = await session(req, 'watch-read', 30);
  if ('error' in s) return s.error;
  try {
    const kv = getKV();
    const { plan } = await getPlan(kv, s.wallet);
    // a failed refresh (inbox busy, KV hiccup) still shows the list as last checked
    if (plan === 'free') await refreshWallet(kv, s.wallet, { allow: walletBudget(kv, s.wallet, plan) }).catch((err) => console.error('[api/watch GET] refresh failed', err instanceof Error ? err.message : ''));
    return json(await watchView(kv, s.wallet, Date.now()));
  } catch (err) {
    console.error('[api/watch GET]', err instanceof Error ? err.message : '');
    return json({ error: 'internal error' }, 500);
  }
}

/** Watch a token. 403 { error: 'limit', limit } past the plan's limit, 409 busy while another edit holds the list. The first check sets its baseline. */
export async function POST(req: Request) {
  const s = await session(req, 'watch-write', 20);
  if ('error' in s) return s.error;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: 'invalid request' }, 400);
  const { mint } = parsed.data;
  try {
    const kv = getKV();
    const { plan } = await getPlan(kv, s.wallet);
    // the limit first: a full list costs no market-data fetch
    const out = await addWatch(kv, s.wallet, plan, { mint, name: null, symbol: null }, Date.now());
    if (!out.ok) return out.error === 'busy' ? json({ error: 'busy' }, 409) : json({ error: out.error, limit: out.limit }, 403);
    const entry = out.list.mints.find((m) => m.mint === mint);
    // the first check sets the baseline and the name; a failed or over-budget check leaves both for a later check
    const check = await checkMint(kv, mint, { allow: walletBudget(kv, s.wallet, plan) }).catch(() => null);
    if (check && entry) {
      if (!entry.name || !entry.symbol) await nameWatch(kv, s.wallet, mint, check.name, check.symbol);
      await refreshMint(kv, s.wallet, entry).catch(() => null);
    }
    return json({ watching: out.list.mints.map((m) => m.mint) });
  } catch (err) {
    console.error('[api/watch POST]', err instanceof Error ? err.message : '');
    return json({ error: 'internal error' }, 500);
  }
}

export async function DELETE(req: Request) {
  const s = await session(req, 'watch-write', 20);
  if ('error' in s) return s.error;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: 'invalid request' }, 400);
  try {
    const list = await removeWatch(getKV(), s.wallet, parsed.data.mint);
    if (list === 'busy') return json({ error: 'busy' }, 409);
    return json({ watching: list.mints.map((m) => m.mint) });
  } catch (err) {
    console.error('[api/watch DELETE]', err instanceof Error ? err.message : '');
    return json({ error: 'internal error' }, 500);
  }
}
