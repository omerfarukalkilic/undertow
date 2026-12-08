import 'server-only';
import { type AskAnswer, type AskResult, MAX_ASK_COST_USD, runAsk } from '@/lib/agent/ask';
import { MAX_QUESTION_CHARS } from '@/lib/agent/prompt';
import type { AnalysisResult } from '@/lib/analyze';
import { getEnv } from '@/lib/env';
import { shortAddress } from '@/lib/format';
import type { KV } from '@/lib/store/kv';
import { consumeQuota, refundQuota, reserveBudget, settleBudget } from '@/lib/store/limits';
import { normalizeText } from '@/lib/verify';

/*
 * One question about one existing report. Order mirrors analyzeToken: reserve budget, consume quota, run, then settle
 * the budget to the actual cost and refund the quota when no answer came back (an answer whose claims all failed
 * verification still counts: the model ran and the page says what was dropped).
 */

export type AskOutcome =
  | { status: 200; answer: AskAnswer; quota: { used: number; limit: number } }
  | { status: 400 | 429 | 502 | 503; error: 'invalid_question' | 'quota_exceeded' | 'ai_unavailable' | 'budget_exhausted' };

export interface AskDeps {
  kv: KV;
  wallet: string;
  plan: 'free' | 'pro';
  ask?: typeof runAsk;
}

/** Trimmed, NFKC, control characters removed; null when empty or too long. */
export function cleanQuestion(raw: string): string | null {
   
  const q = normalizeText(raw).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return q.length >= 3 && q.length <= MAX_QUESTION_CHARS ? q : null;
}

async function safely(what: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.error(`[askQuestion] ${what} failed`, err instanceof Error ? err.message : '');
  }
}

export async function askQuestion(result: AnalysisResult, rawQuestion: string, deps: AskDeps): Promise<AskOutcome> {
  const { kv, wallet, plan, ask = runAsk } = deps;
  const question = cleanQuestion(rawQuestion);
  if (!question) return { status: 400, error: 'invalid_question' };

  const t0 = Date.now();
  const reservation = await reserveBudget(kv, MAX_ASK_COST_USD, getEnv().LLM_DAILY_BUDGET_USD, undefined, { free: plan !== 'pro' });
  if (!reservation.ok) return { status: 503, error: 'budget_exhausted' };

  let spentUsd = 0;
  let quotaKey: string | null = null;
  let keepQuota = false;
  let res: AskResult | null = null;
  try {
    const q = await consumeQuota(kv, wallet, plan, undefined, 'ask');
    if (!q.ok) return { status: 429, error: 'quota_exceeded' };
    quotaKey = q.key;
    spentUsd = MAX_ASK_COST_USD; // until the agent reports its cost
    try {
      res = await ask({ result, question });
      spentUsd = res.costUsd;
    } catch (err) {
      console.error('[askQuestion] agent threw', err instanceof Error ? err.message : '');
    }
    if (!res?.answer) return { status: 502, error: 'ai_unavailable' };
    keepQuota = true;
    return { status: 200, answer: res.answer, quota: { used: q.used, limit: q.limit } };
  } finally {
    const q = quotaKey;
    await safely('settleBudget', () => settleBudget(kv, reservation, spentUsd));
    if (q && !keepQuota) await safely('refundQuota', () => refundQuota(kv, q));
    const line = {
      evt: 'ask',
      mint: result.mint,
      wallet: shortAddress(wallet),
      plan,
      answered: keepQuota,
      error: res?.error,
      declined: res?.answer?.declined,
      kept: res?.answer?.claims.length ?? 0,
      rejected: res?.answer?.rejected.length ?? 0,
      toolCalls: res?.answer?.trace.length ?? 0,
      costUsd: Math.round(spentUsd * 1e4) / 1e4,
      ms: Date.now() - t0,
    };
    console.info(JSON.stringify(line));
  }
}
