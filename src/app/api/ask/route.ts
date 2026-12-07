import { isAddress } from '@solana/kit';
import { z } from 'zod';
import { caseBySlug } from '@/fixtures/cases';
import { MAX_QUESTION_CHARS } from '@/lib/agent/prompt';
import { readCachedAnalysis } from '@/lib/analyze';
import { askQuestion } from '@/lib/ask';
import { guard, json } from '@/lib/auth/request';
import { getSessionWallet } from '@/lib/auth/session';
import { getKV } from '@/lib/store/kv';
import { getPlan } from '@/lib/store/limits';

// a question runs up to 3 data tools and 6 model calls
export const maxDuration = 90;

// the report asked about: an archived case file, or the cached report of a mint (never a new analysis)
const body = z.union([
  z.object({ case: z.string().min(1).max(40), question: z.string().max(MAX_QUESTION_CHARS * 2) }),
  z.object({ mint: z.string().refine(isAddress), question: z.string().max(MAX_QUESTION_CHARS * 2) }),
]);

export async function POST(req: Request) {
  const g = await guard(req, 'ask', 10, 'session');
  if ('error' in g) return g.error;

  const wallet = await getSessionWallet();
  if (!wallet) return json({ error: 'unauthorized' }, 401);

  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: 'invalid request' }, 400);

  try {
    const kv = getKV();
    const d = parsed.data;
    const result = 'case' in d ? (caseBySlug(d.case)?.result ?? null) : await readCachedAnalysis(d.mint, kv);
    if (!result) return json({ error: 'not_found' }, 404);
    const { plan } = await getPlan(kv, wallet);
    const out = await askQuestion(result, d.question, { kv, wallet, plan });
    return 'answer' in out ? json({ answer: out.answer, quota: out.quota }) : json({ error: out.error }, out.status);
  } catch (err) {
    console.error('[api/ask]', err instanceof Error ? err.message : '');
    return json({ error: 'internal error' }, 500);
  }
}
