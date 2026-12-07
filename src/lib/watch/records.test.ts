import { describe, expect, it } from 'vitest';
import type { Evidence } from '@/lib/evidence';
import { changeKey, recordsForChanges, recordsForCheck, slimRecord, txHashOf } from './records';

const ev = (id: string, source: string, value: unknown): Evidence => ({ id: id as Evidence['id'], source, label: `L ${id}`, fetchedAt: '2026-12-07T06:00:00.000Z', value });
const AT = '2026-12-07T05:00:00.000Z';
const T = Date.parse(AT);
const TX = '5'.repeat(88);

describe('slimRecord', () => {
  it('keeps the rows nearest the event time, at most 5, and counts the rest', () => {
    const items = Array.from({ length: 40 }, (_, i) => ({ t: T + (i - 20) * 60_000, volumeUsd: i }));
    const r = slimRecord(ev('E1', 'coingecko:pool_trades', { items }), AT);
    expect(r.items).toHaveLength(5);
    expect((r.items![0] as { t: number }).t).toBe(T);
    expect(r.omitted).toBe(35);
  });

  it('without a time, the first rows; small values as they are; a huge value is left out', () => {
    expect(slimRecord(ev('E1', 'x', { items: [1, 2, 3, 4, 5, 6, 7] })).items).toEqual([1, 2, 3, 4, 5]);
    expect(slimRecord(ev('E2', 'derived:liquidity', { value: 5, usd: 10 }))).toMatchObject({ value: { value: 5, usd: 10 } });
    expect(slimRecord(ev('E3', 'x', { blob: 'x'.repeat(5000) }))).toMatchObject({ omitted: 1 });
    expect(slimRecord(ev('E3', 'x', { blob: 'x'.repeat(5000) }))).not.toHaveProperty('value');
  });

  it('cuts rows until the record fits', () => {
    const items = Array.from({ length: 5 }, (_, i) => ({ t: T + i, pad: 'y'.repeat(900) }));
    const r = slimRecord(ev('E1', 'x', { items }), AT);
    expect(JSON.stringify(r.items).length).toBeLessThanOrEqual(2500);
    expect(r.items!.length).toBeGreaterThan(0);
  });
});

describe('recordsForCheck / recordsForChanges', () => {
  const store = new Map([
    ['E1', ev('E1', 'coingecko:pool_trades', { items: [{ t: T, txHash: TX, volumeUsd: 9000 }, { t: T - 1e7, volumeUsd: 1 }] })],
    ['E9', ev('E9', 'derived:event:large_sell', { value: 12, usd: 9000 })],
    ['E4', ev('E4', 'derived:liquidity', { value: 50_000 })],
  ]);
  const all = recordsForCheck([{ kind: 'large_sell', at: AT, evidence: ['E1', 'E9', 'E404'] }], { liquidity: { evidence: ['E4'] } }, (id) => store.get(id));

  it('per event and signal, derived first, unknown ids skipped', () => {
    expect(all[`event:large_sell@${AT}`].map((r) => r.id)).toEqual(['E9', 'E1']);
    expect(all[`event:large_sell@${AT}`][1].items![0]).toMatchObject({ txHash: TX });
    expect(all['signal:liquidity'].map((r) => r.id)).toEqual(['E4']);
  });

  it('a notification keeps only its own changes’ records', () => {
    const changes = [
      { kind: 'level' as const, from: 'Low' as const, to: 'High' as const, worse: true },
      { kind: 'event' as const, event: { kind: 'large_sell' as const, at: AT, severity: 'high' as const, summary: '', evidence: [] } },
    ];
    expect(changes.map(changeKey)).toEqual([null, `event:large_sell@${AT}`]);
    expect(Object.keys(recordsForChanges(changes, all))).toEqual([`event:large_sell@${AT}`]);
    expect(recordsForChanges(changes, undefined)).toEqual({});
  });
});

describe('txHashOf', () => {
  it('base58 hashes only', () => {
    expect(txHashOf({ txHash: TX })).toBe(TX);
    expect(txHashOf({ txHash: 'javascript:alert(1)' })).toBeNull();
    expect(txHashOf({})).toBeNull();
  });
});
