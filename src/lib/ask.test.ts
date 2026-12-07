import { beforeEach, describe, expect, it, vi } from 'vitest';
import qrbtc from '@/fixtures/cases/qrbtc.json';
import type { AskResult } from '@/lib/agent/ask';
import type { AnalysisResult } from '@/lib/analyze';
import { MemoryKV } from '@/lib/store/kv';
import { askQuestion, cleanQuestion } from './ask';

vi.mock('@/lib/env', () => ({ getEnv: () => ({ LLM_DAILY_BUDGET_USD: 5 }) }));

const result = qrbtc as unknown as AnalysisResult;
const day = () => new Date().toISOString().slice(0, 10);
const W = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';
const usage = { apiCalls: 1, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const answered: AskResult = { answer: { claims: [], rejected: [], evidence: [], trace: [] }, costUsd: 0.01, usage };
const failed: AskResult = { answer: null, error: 'api_error', costUsd: 0.004, usage };

let kv: MemoryKV;
beforeEach(() => {
  kv = new MemoryKV();
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

describe('askQuestion', () => {
  it('answers, keeps the quota use and settles the budget to the actual cost', async () => {
    const out = await askQuestion(result, ' How much did the developer sell? ', { kv, wallet: W, plan: 'free', ask: async () => answered });
    expect(out).toMatchObject({ status: 200, quota: { used: 1, limit: 3 } });
    expect(await kv.get(`quota:ask:${W}:${day()}`)).toBe(1);
    expect(await kv.get(`budget:${day()}`)).toBe(10_000);
    expect(await kv.get(`budget:free:${day()}`)).toBe(10_000);
    // analyses have their own quota
    expect(await kv.get(`quota:${W}:${day()}`)).toBeNull();
  });

  it('refunds the quota and books only the real cost when no answer came back', async () => {
    const out = await askQuestion(result, 'What happened on launch day?', { kv, wallet: W, plan: 'free', ask: async () => failed });
    expect(out).toEqual({ status: 502, error: 'ai_unavailable' });
    expect(await kv.get(`quota:ask:${W}:${day()}`)).toBe(0);
    expect(await kv.get(`budget:${day()}`)).toBe(4_000);
  });

  it('stops at 3 questions a day on Free and 20 on Pro', async () => {
    const ask = async () => answered;
    for (let i = 0; i < 3; i++) expect((await askQuestion(result, 'Why critical?', { kv, wallet: W, plan: 'free', ask })).status).toBe(200);
    expect(await askQuestion(result, 'Why critical?', { kv, wallet: W, plan: 'free', ask })).toEqual({ status: 429, error: 'quota_exceeded' });
    const out = await askQuestion(result, 'Why critical?', { kv, wallet: W, plan: 'pro', ask });
    expect(out).toMatchObject({ status: 200, quota: { used: 4, limit: 20 } });
  });

  it('does not run the agent when the daily budget is used up', async () => {
    await kv.set(`budget:${day()}`, 5_000_000);
    const ask = vi.fn(async () => answered);
    expect(await askQuestion(result, 'Why critical?', { kv, wallet: W, plan: 'pro', ask })).toEqual({ status: 503, error: 'budget_exhausted' });
    expect(ask).not.toHaveBeenCalled();
  });

  it('rejects empty and too long questions before any spend', async () => {
    const ask = vi.fn(async () => answered);
    expect((await askQuestion(result, '  ', { kv, wallet: W, plan: 'free', ask })).status).toBe(400);
    expect((await askQuestion(result, 'x'.repeat(301), { kv, wallet: W, plan: 'free', ask })).status).toBe(400);
    expect(ask).not.toHaveBeenCalled();
    expect(await kv.get(`budget:${day()}`)).toBeNull();
  });
});

describe('cleanQuestion', () => {
  it('collapses whitespace and control characters', () => {
    expect(cleanQuestion(' why\n\n is it\u0007 critical? ')).toBe('why is it critical?');
  });
});
