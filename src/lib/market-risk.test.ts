import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computeLevel } from '@/lib/signals/level';
import type { Severity, Signal } from '@/lib/signals/types';
import { MemoryKV } from '@/lib/store/kv';

const m = vi.hoisted(() => ({ readCachedAnalysis: vi.fn(), quickResults: vi.fn() }));
vi.mock('@/lib/analyze', () => ({ readCachedAnalysis: m.readCachedAnalysis }));
vi.mock('@/lib/wallet-scan', () => ({ quickResults: m.quickResults }));

import { marketRisk } from './market-risk';

const ok = (id: string) => ({ id, status: 'ok' });
const RATED = [ok('mint_authority'), ok('freeze_authority'), ok('liquidity')];

beforeEach(() => vi.resetAllMocks());

describe('marketRisk', () => {
  it('a cached full analysis wins over the quick check; unrated reports show no level', async () => {
    m.readCachedAnalysis.mockImplementation(async (mint: string) =>
      mint === 'A' ? { level: 'Critical', signals: RATED } : mint === 'B' ? { level: 'Low', signals: [ok('liquidity')] } : null,
    );
    m.quickResults.mockResolvedValue(new Map([['C', { mint: 'C', level: 'Low' }]]));
    const r = await marketRisk(['A', 'B', 'C'], { kv: new MemoryKV() });
    expect(r.get('A')).toEqual({ kind: 'full', level: 'Critical' });
    expect(r.get('B')).toEqual({ kind: 'full', level: null });
    expect(r.get('C')).toEqual({ kind: 'quick', item: { mint: 'C', level: 'Low' } });
    expect(m.quickResults).toHaveBeenCalledWith(['C'], expect.anything());
  });

  it('a full analysis carries the reason for its level, and none when the reason would disagree with it', async () => {
    const sig = (id: string, severity: string) => ({ ...ok(id), severity });
    const critical = [...RATED.filter((x: { id: string }) => x.id !== 'liquidity'), sig('liquidity', 'high'), sig('event_holder_spike', 'high')];
    m.readCachedAnalysis.mockImplementation(async (mint: string) => (mint === 'A' ? { level: 'Critical', signals: critical } : { level: 'Critical', signals: RATED }));
    const r = await marketRisk(['A', 'B'], { kv: new MemoryKV() });
    const a = r.get('A');
    expect(a?.kind === 'full' && a.why?.rule).toBe('two_high');
    const b = r.get('B');
    expect(b?.kind === 'full' && b.why).toBeUndefined();
  });

  it('a failing cache read falls back to the quick check', async () => {
    m.readCachedAnalysis.mockRejectedValue(new Error('kv down'));
    m.quickResults.mockResolvedValue(new Map([['A', { mint: 'A', level: 'High' }]]));
    const r = await marketRisk(['A'], { kv: new MemoryKV() });
    expect(r.get('A')?.kind).toBe('quick');
  });
});

// The UI calls a quick level a floor ("the full analysis can only rate it the same or higher"). That holds only if
// reading more signals never lowers computeLevel.
describe('computeLevel is monotone in added signals', () => {
  const SEV: Severity[] = ['none', 'low', 'medium', 'high', 'critical'];
  const IDS = ['mint_authority', 'freeze_authority', 'liquidity', 'top10_share', 'event_dump', 'event_holder_spike', 'x1', 'x2'];
  const rank = { Low: 0, Medium: 1, High: 2, Critical: 3 } as const;
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
  it('superset level >= subset level (2000 random cases)', () => {
    for (let i = 0; i < 2000; i++) {
      const all = IDS.map((id) => ({ id, status: 'ok', severity: SEV[rnd(5)] }) as unknown as Signal);
      const sub = all.filter(() => rnd(2) === 0);
      expect(rank[computeLevel(all)]).toBeGreaterThanOrEqual(rank[computeLevel(sub)]);
    }
  });
});

describe('marketRisk cache', () => {
  it('one cached column per list, reused only for the same tokens', async () => {
    m.readCachedAnalysis.mockResolvedValue(null);
    m.quickResults.mockImplementation(async (ms: string[]) => new Map(ms.map((x) => [x, { mint: x, level: 'High' }])));
    const kv = new MemoryKV();
    await marketRisk(['A', 'B'], { kv, cacheKey: 'risk:trending' });
    await marketRisk(['A', 'B'], { kv, cacheKey: 'risk:trending' });
    expect(m.quickResults).toHaveBeenCalledTimes(1);
    await marketRisk(['B', 'C'], { kv, cacheKey: 'risk:trending' });
    expect(m.quickResults).toHaveBeenCalledTimes(2);
  });

  it('a failed quick check is not cached', async () => {
    m.readCachedAnalysis.mockResolvedValue(null);
    m.quickResults.mockResolvedValue(new Map([['A', { mint: 'A', error: true }]]));
    const kv = new MemoryKV();
    await marketRisk(['A'], { kv, cacheKey: 'risk:x' });
    await marketRisk(['A'], { kv, cacheKey: 'risk:x' });
    expect(m.quickResults).toHaveBeenCalledTimes(2);
  });
});
