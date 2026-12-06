import { describe, expect, it } from 'vitest';
import { MemoryKV } from './kv';
import {
  budgetAvailable,
  consumeQuota,
  getCachedReport,
  getPlan,
  grantPro,
  rateLimitIp,
  recordSpend,
  refundQuota,
  setCachedReport,
  usageCostUsd,
} from './limits';

const W = 'wallet1';

describe('quota', () => {
  it('free: 3 succeed, 4th fails, used stays 3', async () => {
    const kv = new MemoryKV();
    for (let i = 1; i <= 3; i++) {
      const r = await consumeQuota(kv, W, 'free');
      expect(r).toEqual({ ok: true, used: i, limit: 3 });
    }
    expect(await consumeQuota(kv, W, 'free')).toEqual({ ok: false, used: 3, limit: 3 });
    expect(await consumeQuota(kv, W, 'free')).toEqual({ ok: false, used: 3, limit: 3 });
  });

  it('concurrent 5 consumeQuota via Promise.all → exactly 3 ok', async () => {
    const kv = new MemoryKV();
    const rs = await Promise.all(Array.from({ length: 5 }, () => consumeQuota(kv, W, 'free')));
    expect(rs.filter((r) => r.ok)).toHaveLength(3);
  });

  it('refundQuota restores one use', async () => {
    const kv = new MemoryKV();
    for (let i = 0; i < 3; i++) await consumeQuota(kv, W, 'free');
    await refundQuota(kv, W);
    expect((await consumeQuota(kv, W, 'free')).ok).toBe(true);
  });

  it('pro limit is 10', async () => {
    const kv = new MemoryKV();
    for (let i = 0; i < 10; i++) expect((await consumeQuota(kv, W, 'pro')).ok).toBe(true);
    expect(await consumeQuota(kv, W, 'pro')).toEqual({ ok: false, used: 10, limit: 10 });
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
  it('budget: spend 4.99 available, +0.02 not available', async () => {
    const kv = new MemoryKV();
    await recordSpend(kv, 4.99);
    expect(await budgetAvailable(kv, 5)).toBe(true);
    await recordSpend(kv, 0.02);
    expect(await budgetAvailable(kv, 5)).toBe(false);
  });

  it('usageCostUsd(1e6 in, 1e6 out) === 24', () => {
    expect(usageCostUsd({ input_tokens: 1e6, output_tokens: 1e6 })).toBe(24);
  });

  it('usageCostUsd counts cache tokens at the input rate', () => {
    expect(
      usageCostUsd({
        input_tokens: 0,
        output_tokens: 0,
        cache_read_input_tokens: 1e6,
        cache_creation_input_tokens: 1e6,
      }),
    ).toBe(8);
  });
});

describe('plan', () => {
  it('grantPro extends from existing future expiry', async () => {
    const now = Date.UTC(2026, 0, 1);
    const kv = new MemoryKV(() => now);
    const first = await grantPro(kv, W, 30, () => now);
    expect(first).toBe(new Date(now + 30 * 86_400_000).toISOString());
    const second = await grantPro(kv, W, 30, () => now);
    expect(second).toBe(new Date(now + 60 * 86_400_000).toISOString());
    expect(await getPlan(kv, W, () => now)).toEqual({ plan: 'pro', proUntil: second });
  });

  it('getPlan is free when expired or absent', async () => {
    const now = Date.UTC(2026, 0, 1);
    const kv = new MemoryKV(() => now);
    expect(await getPlan(kv, W, () => now)).toEqual({ plan: 'free' });
    await grantPro(kv, W, 1, () => now);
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
