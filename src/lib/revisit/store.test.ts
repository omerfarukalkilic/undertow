import { describe, expect, it, vi } from 'vitest';
import type { Signal } from '@/lib/signals/types';
import { MemoryKV } from '@/lib/store/kv';
import { recordView, seenKey, withRevisit } from './store';

const sig = (id: string, severity: Signal['severity']): Signal => ({ id, status: 'ok', severity, value: null, summary: id, evidence: [] }) as unknown as Signal;
const result = (generatedAt: string, level: 'Low' | 'High', liq: Signal['severity'] = 'none') => ({
  mint: 'MINT',
  generatedAt,
  level,
  signals: [sig('mint_authority', 'none'), sig('freeze_authority', 'none'), sig('liquidity', liq)],
  timeline: [],
});

describe('recordView', () => {
  it('first look → null, stored with a 30-day TTL', async () => {
    const kv = new MemoryKV();
    const set = vi.spyOn(kv, 'set');
    expect(await recordView(kv, 'W', result('2026-12-05T00:00:00.000Z', 'Low'))).toBeNull();
    expect(set).toHaveBeenCalledWith(seenKey('W', 'MINT'), expect.anything(), { ttlSec: 30 * 86_400 });
  });

  it('a result over an hour newer compares against the one seen before, and keeps doing so on refresh', async () => {
    const kv = new MemoryKV();
    await recordView(kv, 'W', result('2026-12-05T00:00:00.000Z', 'Low'));
    const r = await recordView(kv, 'W', result('2026-12-07T00:00:00.000Z', 'High', 'medium'));
    expect(r).toEqual({
      since: '2026-12-05T00:00:00.000Z',
      changes: [
        { kind: 'level', from: 'Low', to: 'High', worse: true },
        expect.objectContaining({ kind: 'signal', id: 'liquidity', from: 'none', to: 'medium' }),
      ],
    });
    // same result again (refresh, cached read): same card
    expect(await recordView(kv, 'W', result('2026-12-07T00:00:00.000Z', 'High', 'medium'))).toEqual(r);
    // a re-run 20 minutes later still compares against 12-05
    const again = await recordView(kv, 'W', result('2026-12-07T00:20:00.000Z', 'High'));
    expect(again).toMatchObject({ since: '2026-12-05T00:00:00.000Z', changes: [{ kind: 'level' }] });
  });

  it('a result less than an hour after the first look has nothing to compare against yet', async () => {
    const kv = new MemoryKV();
    await recordView(kv, 'W', result('2026-12-05T00:00:00.000Z', 'Low'));
    expect(await recordView(kv, 'W', result('2026-12-05T00:30:00.000Z', 'High'))).toBeNull();
  });

  it('looks every 30 minutes: a card from the hour mark on, and a rise in between is not lost', async () => {
    const kv = new MemoryKV();
    const at = (min: number) => new Date(Date.parse('2026-12-07T00:00:00.000Z') + min * 60_000).toISOString();
    expect(await recordView(kv, 'W', result(at(0), 'Low'))).toBeNull();
    expect(await recordView(kv, 'W', result(at(30), 'High'))).toBeNull(); // the rise happens inside the first hour
    expect(await recordView(kv, 'W', result(at(60), 'High'))).toMatchObject({ since: at(0), changes: [{ kind: 'level', from: 'Low', to: 'High' }] });
    expect(await recordView(kv, 'W', result(at(90), 'High'))).toMatchObject({ since: at(0), changes: [{ kind: 'level' }] }); // same comparison within the hour
    expect(await recordView(kv, 'W', result(at(120), 'High'))).toMatchObject({ since: at(60), changes: [] });
  });

  it('an older result than the last one seen does not overwrite it', async () => {
    const kv = new MemoryKV();
    await recordView(kv, 'W', result('2026-12-05T00:00:00.000Z', 'Low'));
    await recordView(kv, 'W', result('2026-12-07T00:00:00.000Z', 'High'));
    await recordView(kv, 'W', result('2026-12-06T00:00:00.000Z', 'Low'));
    expect((await kv.get<{ last: { at: string } }>(seenKey('W', 'MINT')))!.last.at).toBe('2026-12-07T00:00:00.000Z');
  });

  it('per wallet: another wallet starts fresh', async () => {
    const kv = new MemoryKV();
    await recordView(kv, 'W', result('2026-12-05T00:00:00.000Z', 'Low'));
    expect(await recordView(kv, 'OTHER', result('2026-12-07T00:00:00.000Z', 'High'))).toBeNull();
  });
});

describe('withRevisit', () => {
  const r = result('2026-12-05T00:00:00.000Z', 'Low') as never;
  it('signed out: the result untouched, nothing stored', async () => {
    const kv = new MemoryKV();
    expect(await withRevisit(kv, null, r)).toBe(r);
    expect(await kv.get(seenKey('W', 'MINT'))).toBeNull();
  });
  it('a KV failure drops only the card', async () => {
    const kv = new MemoryKV();
    vi.spyOn(kv, 'get').mockRejectedValue(new Error('down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await withRevisit(kv, 'W', r)).toBe(r);
  });
});
