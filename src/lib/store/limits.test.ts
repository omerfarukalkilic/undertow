import { describe, expect, it } from 'vitest';
import { MemoryKV } from './kv';
import {
  budgetAvailable,
  consumeQuota,
  getCachedReport,
  getPlan,
  grantPro,
  rateLimitIp,
  reserveBudget,
  settleBudget,
  MAX_ANALYSIS_COST_USD,
  refundQuota,
  setCachedReport,
  priceCard,
  usageCostUsd,
} from './limits';

const W = 'wallet1';

describe('quota', () => {
  it('free: 3 succeed, 4th fails, used stays 3', async () => {
    const kv = new MemoryKV();
    for (let i = 1; i <= 3; i++) {
      const r = await consumeQuota(kv, W, 'free');
      expect(r).toMatchObject({ ok: true, used: i, limit: 3 });
    }
    expect(await consumeQuota(kv, W, 'free')).toMatchObject({ ok: false, used: 3, limit: 3 });
    expect(await consumeQuota(kv, W, 'free')).toMatchObject({ ok: false, used: 3, limit: 3 });
  });

  it('concurrent 5 consumeQuota via Promise.all → exactly 3 ok', async () => {
    const kv = new MemoryKV();
    const rs = await Promise.all(Array.from({ length: 5 }, () => consumeQuota(kv, W, 'free')));
    expect(rs.filter((r) => r.ok)).toHaveLength(3);
  });

  it('refundQuota restores one use', async () => {
    const kv = new MemoryKV();
    for (let i = 0; i < 3; i++) await consumeQuota(kv, W, 'free');
    await refundQuota(kv, (await consumeQuota(kv, W, 'free')).key);
    await refundQuota(kv, (await consumeQuota(kv, W, 'free')).key);
    expect((await consumeQuota(kv, W, 'free')).ok).toBe(true);
  });

  it('pro limit is 10', async () => {
    const kv = new MemoryKV();
    for (let i = 0; i < 10; i++) expect((await consumeQuota(kv, W, 'pro')).ok).toBe(true);
    expect(await consumeQuota(kv, W, 'pro')).toMatchObject({ ok: false, used: 10, limit: 10 });
  });

  it('refund after midnight hits the original day; double refund never goes below 0', async () => {
    let t = Date.UTC(2026, 0, 1, 23, 59);
    const kv = new MemoryKV(() => t);
    const r = await consumeQuota(kv, W, 'free', () => t);
    t += 2 * 60_000;
    await refundQuota(kv, r.key);
    await refundQuota(kv, r.key);
    expect(await kv.get(r.key)).toBe(0);
    expect(await kv.get(`quota:${W}:2026-01-02`)).toBeNull();
  });

  it('resets on the next UTC day', async () => {
    let t = Date.UTC(2026, 0, 1, 23, 59);
    const kv = new MemoryKV(() => t);
    for (let i = 0; i < 3; i++) await consumeQuota(kv, W, 'free', () => t);
    expect((await consumeQuota(kv, W, 'free', () => t)).ok).toBe(false);
    t += 2 * 60_000;
    expect((await consumeQuota(kv, W, 'free', () => t)).ok).toBe(true);
  });
});

describe('budget', () => {
  it('Free analyses stop at 60% of the cap; Pro can still use the rest', async () => {
    const kv = new MemoryKV();
    const free = await Promise.all(Array.from({ length: 10 }, () => reserveBudget(kv, 0.5, 5, undefined, { free: true })));
    expect(free.filter((r) => r.ok)).toHaveLength(6);
    const pro = await Promise.all(Array.from({ length: 10 }, () => reserveBudget(kv, 0.5, 5)));
    expect(pro.filter((r) => r.ok)).toHaveLength(4);
    // settling a Free run at its real cost frees room in both counters
    await settleBudget(kv, free[0], 0.1);
    expect((await reserveBudget(kv, 0.4, 5, undefined, { free: true })).ok).toBe(true);
  });

  it('concurrent 20 reserveBudget(0.5) with cap 5 → exactly 10 ok', async () => {
    const kv = new MemoryKV();
    const rs = await Promise.all(Array.from({ length: 20 }, () => reserveBudget(kv, MAX_ANALYSIS_COST_USD, 5)));
    expect(rs.filter((r) => r.ok)).toHaveLength(10);
    expect(await budgetAvailable(kv, 5)).toBe(false);
  });

  it('settle lowers to actual', async () => {
    const kv = new MemoryKV();
    const r = await reserveBudget(kv, 0.5, 5);
    await settleBudget(kv, r, 0.1);
    expect(await kv.get(r.dayKey)).toBe(100_000);
  });

  it('settle with NaN leaves reservation', async () => {
    const kv = new MemoryKV();
    const r = await reserveBudget(kv, 0.5, 5);
    await settleBudget(kv, r, NaN);
    expect(await kv.get(r.dayKey)).toBe(500_000);
  });

  it('reserve with NaN throws', async () => {
    await expect(reserveBudget(new MemoryKV(), NaN, 5)).rejects.toThrow();
  });

  it('settle after UTC midnight adjusts the original day key', async () => {
    let t = Date.UTC(2026, 0, 1, 23, 59);
    const kv = new MemoryKV(() => t);
    const r = await reserveBudget(kv, 0.5, 5, () => t);
    t += 2 * 60_000;
    await settleBudget(kv, r, 0.2);
    expect(await kv.get(r.dayKey)).toBe(200_000);
    expect(await kv.get('budget:2026-01-02')).toBeNull();
  });

  it('usageCostUsd(1e6 in, 1e6 out) on Opus === 24', () => {
    expect(usageCostUsd({ input_tokens: 1e6, output_tokens: 1e6 }, 'claude-opus-5-5')).toBe(24);
  });

  const cacheUsage = { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 1e6 };
  it.each([
    ['claude-opus-5-5', 4 + 20 + 0.2 + 5],
    ['claude-sonnet-5-5', 2 + 10 + 0.1 + 2.5],
    ['claude-haiku-5-5', 0.5 + 2.5 + 0.05 + 0.625], // 3M prompt tokens: long tier
    ['claude-haiku-4', 10 + 50 + 1 + 12.5], // unknown id: conservative fallback
  ])('usageCostUsd prices %s with cache read/write rates', (model, usd) => {
    expect(usageCostUsd(cacheUsage, model)).toBeCloseTo(usd, 9);
  });

  it('Haiku switches tier above 100,000 prompt tokens (input + cache read + cache write)', () => {
    const at = { input_tokens: 40_000, output_tokens: 1e6, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 10_000 };
    expect(usageCostUsd(at, 'claude-haiku-5-5')).toBeCloseTo((40_000 * 0.1 + 50_000 * 0.01 + 10_000 * 0.125 + 1e6 * 0.5) / 1e6, 9);
    const over = { ...at, cache_creation_input_tokens: 10_001 };
    expect(usageCostUsd(over, 'claude-haiku-5-5')).toBeCloseTo((40_000 * 0.5 + 50_000 * 0.05 + 10_001 * 0.625 + 1e6 * 2.5) / 1e6, 9);
    expect(priceCard('claude-haiku-5-5', 100_000).input).toBe(0.1);
    expect(priceCard('claude-haiku-5-5', 100_001).input).toBe(0.5);
  });

  it('unknown model is never cheaper than any known card, at any prompt size', () => {
    const fb = priceCard('typo-model');
    for (const m of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']) {
      for (const n of [0, 100_000, 100_001]) {
        const c = priceCard(m, n);
        expect(fb.input).toBeGreaterThanOrEqual(c.input);
        expect(fb.output).toBeGreaterThanOrEqual(c.output);
        expect(fb.cacheRead).toBeGreaterThanOrEqual(c.cacheRead);
        expect(fb.cacheWrite).toBeGreaterThanOrEqual(c.cacheWrite);
      }
    }
  });
});

describe('plan', () => {
  it('grantPro extends from existing future expiry', async () => {
    const now = Date.UTC(2026, 0, 1);
    const kv = new MemoryKV(() => now);
    const first = await grantPro(kv, W, 'sig1', 30, () => now);
    expect(first).toBe(new Date(now + 30 * 86_400_000).toISOString());
    const second = await grantPro(kv, W, 'sig2', 30, () => now);
    expect(second).toBe(new Date(now + 60 * 86_400_000).toISOString());
    expect(await getPlan(kv, W, () => now)).toEqual({ plan: 'pro', proUntil: second });
  });

  it('grantPro is idempotent per signature: the same signature never extends twice', async () => {
    const now = Date.UTC(2026, 0, 1);
    const kv = new MemoryKV(() => now);
    const first = await grantPro(kv, W, 'sig1', 30, () => now);
    expect(await grantPro(kv, W, 'sig1', 30, () => now)).toBe(first);
    expect(await grantPro(kv, W, 'sig2', 30, () => now)).toBe(new Date(now + 60 * 86_400_000).toISOString());
    expect(await grantPro(kv, W, 'sig1', 30, () => now)).toBe(new Date(now + 60 * 86_400_000).toISOString());
  });

  it('reads and extends a pass stored before signatures were kept (bare ISO string)', async () => {
    const now = Date.UTC(2026, 0, 1);
    const kv = new MemoryKV(() => now);
    const old = new Date(now + 10 * 86_400_000).toISOString();
    await kv.set(`pro:${W}`, old);
    expect(await getPlan(kv, W, () => now)).toEqual({ plan: 'pro', proUntil: old });
    expect(await grantPro(kv, W, 'sig1', 30, () => now)).toBe(new Date(now + 40 * 86_400_000).toISOString());
  });

  it('getPlan is free when expired or absent', async () => {
    const now = Date.UTC(2026, 0, 1);
    const kv = new MemoryKV(() => now);
    expect(await getPlan(kv, W, () => now)).toEqual({ plan: 'free' });
    await grantPro(kv, W, 'sig1', 1, () => now);
    expect((await getPlan(kv, W, () => now + 2 * 86_400_000)).plan).toBe('free');
  });
});

describe('cache and rate limit', () => {
  it('caches reports for 900s', async () => {
    let t = 0;
    const kv = new MemoryKV(() => t);
    await setCachedReport(kv, 'mint', { a: 1 });
    expect(await getCachedReport(kv, 'mint')).toEqual({ a: 1 });
    t += 901_000;
    expect(await getCachedReport(kv, 'mint')).toBeNull();
  });

  it('rateLimitIp allows limit then blocks, new window resets', async () => {
    let t = 60_000 * 10;
    const kv = new MemoryKV(() => t);
    for (let i = 0; i < 3; i++) expect(await rateLimitIp(kv, '1.1.1.1', 3, 60, () => t)).toBe(true);
    expect(await rateLimitIp(kv, '1.1.1.1', 3, 60, () => t)).toBe(false);
    t += 60_000;
    expect(await rateLimitIp(kv, '1.1.1.1', 3, 60, () => t)).toBe(true);
  });
});
