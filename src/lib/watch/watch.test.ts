import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { computeSignals } from '@/lib/analyze';
import type { Change } from '@/lib/revisit/diff';
import type { TimelineEvent } from '@/lib/signals/events';
import type { RiskLevel, Signal } from '@/lib/signals/types';
import { EvidenceStore } from '@/lib/evidence';
import { MemoryKV } from '@/lib/store/kv';
import { grantPro } from '@/lib/store/limits';
import { cronAuthorized, watchView } from './api';
import { meaningful, refreshWallet } from './check';
import { nextBatch, runDailyCheck } from './cron';
import { addWatch, getInbox, getWatch, markInboxRead, removeWatch, unreadCount, watchedWallets, WATCH_LIMITS } from './store';

const T0 = Date.parse('2026-12-07T00:00:00.000Z');
const HOUR = 3_600_000;
const sig = (id: string, severity: Signal['severity']): Signal => ({ id, status: 'ok', severity, value: null, summary: `${id} ${severity}`, evidence: [] }) as unknown as Signal;

type State = { level: RiskLevel; liq?: Signal['severity']; mint?: Signal['severity'] | 'missing'; events?: TimelineEvent[] };
function fakeCompute(state: Record<string, State>, calls: string[] = []) {
  return (async (mint: string) => {
    calls.push(mint);
    const s = state[mint];
    if (!s) throw new Error('upstream');
    return {
      snapshot: { name: `N-${mint}`, symbol: mint },
      level: s.level,
      signals: [
        s.mint === 'missing' ? { ...sig('mint_authority', 'none'), status: 'unavailable' } : sig('mint_authority', s.mint ?? 'none'),
        sig('freeze_authority', 'none'),
        sig('liquidity', s.liq ?? 'none'),
      ],
      events: s.events ?? [],
    };
  }) as unknown as typeof computeSignals;
}
const entry = (mint: string) => ({ mint, name: null, symbol: null });

let kv: MemoryKV;
let clock: number;
beforeEach(() => {
  clock = T0;
  kv = new MemoryKV(() => clock);
});

describe('watch store', () => {
  it('limits by plan, ignores duplicates, keeps the wallet index in step', async () => {
    for (let i = 0; i < WATCH_LIMITS.free; i++) expect((await addWatch(kv, 'W', 'free', entry(`M${i}`), clock)).ok).toBe(true);
    expect(await addWatch(kv, 'W', 'free', entry('M0'), clock)).toMatchObject({ ok: true });
    expect(await addWatch(kv, 'W', 'free', entry('MX'), clock)).toEqual({ ok: false, error: 'limit', limit: 3 });
    expect(await watchedWallets(kv)).toEqual([]); // Free lists are not in the daily check's index
    expect((await addWatch(kv, 'W', 'pro', entry('MX'), clock)).ok).toBe(true);
    expect(await watchedWallets(kv)).toEqual(['W']);
    for (const m of ['M0', 'M1', 'M2', 'MX']) await removeWatch(kv, 'W', m);
    expect((await getWatch(kv, 'W')).mints).toEqual([]);
    expect(await watchedWallets(kv)).toEqual([]);
  });

  it('inbox unread count follows readAt', async () => {
    const { pushInbox } = await import('./store');
    await pushInbox(kv, 'W', [{ id: 'a', mint: 'M', name: null, symbol: null, at: '2026-12-07T01:00:00.000Z', since: 'x', changes: [] }], Date.parse('2026-12-07T01:00:00.000Z'));
    expect(unreadCount(await getInbox(kv, 'W'))).toBe(1);
    await markInboxRead(kv, 'W', Date.parse('2026-12-07T02:00:00.000Z'));
    expect(unreadCount(await getInbox(kv, 'W'))).toBe(0);
  });

  it('inbox keeps the newest 50', async () => {
    const { pushInbox } = await import('./store');
    const item = (i: number) => ({ id: `i${i}`, mint: 'M', name: null, symbol: null, at: new Date(T0 + i).toISOString(), since: 'x', changes: [] });
    for (let i = 0; i < 60; i++) await pushInbox(kv, 'W', [item(i)]);
    const inbox = await getInbox(kv, 'W');
    expect(inbox.items).toHaveLength(50);
    expect(inbox.items[0].id).toBe('i59');
  });
});

describe('concurrent list edits', () => {
  it('two adds at once from two tabs: both kept', async () => {
    const get = kv.get.bind(kv);
    // a network-like gap between read and write, as with Upstash
    vi.spyOn(kv, 'get').mockImplementation(async (k) => {
      const v = await get(k);
      await new Promise((r) => setTimeout(r, 5));
      return v;
    });
    const out = await Promise.all([addWatch(kv, 'W', 'pro', entry('A'), clock), addWatch(kv, 'W', 'pro', entry('B'), clock)]);
    expect(out.every((o) => o.ok)).toBe(true);
    expect((await getWatch(kv, 'W')).mints.map((m) => m.mint).sort()).toEqual(['A', 'B']);
  });

  it('the limit holds under concurrent adds', async () => {
    await addWatch(kv, 'W', 'free', entry('A'), clock);
    await addWatch(kv, 'W', 'free', entry('B'), clock);
    const out = await Promise.all([addWatch(kv, 'W', 'free', entry('C'), clock), addWatch(kv, 'W', 'free', entry('D'), clock)]);
    expect(out.filter((o) => o.ok)).toHaveLength(1);
    expect((await getWatch(kv, 'W')).mints).toHaveLength(3);
  });

  it('busy when the list stays locked', async () => {
    await kv.set('watchlock:W', 'other', { ttlSec: 10 });
    expect(await addWatch(kv, 'W', 'pro', entry('A'), clock)).toEqual({ ok: false, error: 'busy' });
    expect(await removeWatch(kv, 'W', 'A')).toBe('busy');
  });
});

describe('index', () => {
  it('concurrent Pro adds from many wallets all land in the index', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => addWatch(kv, `P${i}`, 'pro', entry('A'), clock)));
    expect(await watchedWallets(kv)).toHaveLength(20);
  });

  it('free sign-ins cannot push Pro wallets out of the daily check', async () => {
    await addWatch(kv, 'PRO', 'pro', entry('A'), clock);
    for (let i = 0; i < 50; i++) await addWatch(kv, `F${i}`, 'free', entry('A'), clock);
    expect(await watchedWallets(kv)).toEqual(['PRO']);
  });
  it('a wallet whose Pro ended leaves the index at the next run', async () => {
    await addWatch(kv, 'EX', 'pro', entry('A'), clock); // no pro record: plan is free now
    await runDailyCheck(kv, { compute: fakeCompute({ A: { level: 'Low' } }), now: () => clock });
    expect(await watchedWallets(kv)).toEqual([]);
  });
});

describe('meaningful', () => {
  const lv = (from: string, to: string, worse: boolean) => ({ kind: 'level', from, to, worse }) as Change;
  it('level up between rated levels only', () => {
    expect(meaningful(lv('Medium', 'High', true))).toBe(true);
    expect(meaningful(lv('High', 'Medium', false))).toBe(false);
    expect(meaningful(lv('Not rated', 'High', true))).toBe(false);
    expect(meaningful(lv('Low', 'Not rated', false))).toBe(false);
  });
  it('a signal that got worse to high or critical; the three event kinds', () => {
    const s = (to: Signal['severity'], worse = true) => ({ kind: 'signal', id: 'liquidity', from: 'none', to, worse, summary: '', evidence: [] }) as Change;
    expect(meaningful(s('high'))).toBe(true);
    expect(meaningful(s('medium'))).toBe(false);
    expect(meaningful(s('critical', false))).toBe(false);
    const e = (kind: string) => ({ kind: 'event', event: { kind, at: '', severity: 'medium', summary: '', evidence: [] } }) as Change;
    expect(['large_sell', 'dev_sell', 'liquidity_drop', 'volume_spike', 'holder_spike'].map((k) => meaningful(e(k)))).toEqual([true, true, true, false, false]);
  });
});

describe('refreshWallet', () => {
  it('first check sets the baseline; a later check notifies meaningful changes once', async () => {
    await addWatch(kv, 'W', 'free', entry('A'), clock);
    const state: Record<string, State> = { A: { level: 'Medium' } };
    const compute = fakeCompute(state);
    expect(await refreshWallet(kv, 'W', { compute, now: () => clock })).toEqual({ checked: 1, failed: 0, notified: 0 });

    clock += 20 * 60_000; // past the 15-minute shared check
    state.A = { level: 'High', liq: 'high' };
    expect((await refreshWallet(kv, 'W', { compute, now: () => clock })).notified).toBe(1);
    const inbox = await getInbox(kv, 'W');
    expect(inbox.items[0]).toMatchObject({ mint: 'A', name: 'N-A', since: new Date(T0).toISOString() });
    expect(inbox.items[0].changes.map((c) => c.kind)).toEqual(['level', 'signal']);

    // same cached check again: nothing new
    expect((await refreshWallet(kv, 'W', { compute, now: () => clock })).notified).toBe(0);
    clock += 20 * 60_000;
    expect((await refreshWallet(kv, 'W', { compute, now: () => clock })).notified).toBe(0); // unchanged data
  });

  it('a failed token is counted and does not stop the others', async () => {
    await addWatch(kv, 'W', 'free', entry('A'), clock);
    await addWatch(kv, 'W', 'free', entry('BROKEN'), clock);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await refreshWallet(kv, 'W', { compute: fakeCompute({ A: { level: 'Low' } }), now: () => clock })).toEqual({ checked: 1, failed: 1, notified: 0 });
  });
});

describe('records at detection', () => {
  it('a notification carries the records its event was detected from, as they were then', async () => {
    await addWatch(kv, 'W', 'free', entry('A'), clock);
    const quiet = fakeCompute({ A: { level: 'Low' } });
    await refreshWallet(kv, 'W', { compute: quiet, now: () => clock });
    clock += 20 * 60_000;
    const at = new Date(clock - HOUR).toISOString();
    const store = new EvidenceStore();
    const tx = '4'.repeat(88);
    const trades = store.add('coingecko:pool_trades', 'Trades of top pool P', { items: [{ t: Date.parse(at), kind: 'sell', volumeUsd: 9000, txHash: tx }] });
    const derived = store.add('derived:event:large_sell', 'large sell', { value: 12, usd: 9000 });
    const ev: TimelineEvent = { at, kind: 'large_sell', magnitude: 12, summary: 'Sold $9,000', evidence: [trades, derived], origin: 'code', severity: 'high' };
    const withSale = (async () => ({ ...(await quiet('A')), events: [ev], store })) as unknown as typeof computeSignals;
    expect((await refreshWallet(kv, 'W', { compute: withSale, now: () => clock })).notified).toBe(1);
    const item = (await getInbox(kv, 'W')).items[0];
    const recs = item.records![`event:large_sell@${at}`];
    expect(recs.map((r) => r.source)).toEqual(['derived:event:large_sell', 'coingecko:pool_trades']);
    expect(recs[1].items).toEqual([{ t: Date.parse(at), kind: 'sell', volumeUsd: 9000, txHash: tx }]);
  });
});

describe('refreshWallet write order', () => {
  async function risen(state: Record<string, State>) {
    await addWatch(kv, 'W', 'free', entry('A'), clock);
    await refreshWallet(kv, 'W', { compute: fakeCompute(state), now: () => clock });
    clock += 20 * 60_000;
    state.A = { level: 'High' };
  }

  it('an inbox write failure loses nothing: the retry finds the change again', async () => {
    const state: Record<string, State> = { A: { level: 'Low' } };
    await risen(state);
    const set = kv.set.bind(kv);
    let fail = true;
    vi.spyOn(kv, 'set').mockImplementation(async (k, v, o) => {
      if (k.startsWith('inbox:') && fail) {
        fail = false;
        throw new Error('kv down');
      }
      return set(k, v, o);
    });
    await expect(refreshWallet(kv, 'W', { compute: fakeCompute(state), now: () => clock })).rejects.toThrow('kv down');
    expect((await refreshWallet(kv, 'W', { compute: fakeCompute(state), now: () => clock })).notified).toBe(1);
    expect((await getInbox(kv, 'W')).items[0].changes[0]).toMatchObject({ kind: 'level', from: 'Low', to: 'High' });
  });

  it('a baseline write failure after the inbox write does not show the change twice', async () => {
    const state: Record<string, State> = { A: { level: 'Low' } };
    await risen(state);
    const set = kv.set.bind(kv);
    let fail = true;
    vi.spyOn(kv, 'set').mockImplementation(async (k, v, o) => {
      if (k.startsWith('watchbase:') && fail) {
        fail = false;
        throw new Error('kv down');
      }
      return set(k, v, o);
    });
    await expect(refreshWallet(kv, 'W', { compute: fakeCompute(state), now: () => clock })).rejects.toThrow('kv down');
    await refreshWallet(kv, 'W', { compute: fakeCompute(state), now: () => clock });
    expect((await getInbox(kv, 'W')).items).toHaveLength(1);
  });
});

describe('runDailyCheck', () => {
  it('checks Pro wallets only, each token once across wallets, capped per run', async () => {
    await grantPro(kv, 'P1', 'sig1', 30, () => clock);
    await grantPro(kv, 'P2', 'sig2', 30, () => clock);
    await addWatch(kv, 'P1', 'pro', entry('A'), clock);
    await addWatch(kv, 'P1', 'pro', entry('B'), clock);
    await addWatch(kv, 'P2', 'pro', entry('A'), clock);
    await addWatch(kv, 'FREE', 'free', entry('C'), clock);
    const calls: string[] = [];
    const state: Record<string, State> = { A: { level: 'Low' }, B: { level: 'Low' }, C: { level: 'Low' } };
    const s1 = await runDailyCheck(kv, { compute: fakeCompute(state, calls), now: () => clock });
    expect(s1).toEqual({ wallets: 2, failedWallets: 0, mints: 2, skippedMints: 0, failedMints: 0, notified: 0 });
    expect(calls.sort()).toEqual(['A', 'B']);

    clock += 24 * HOUR;
    state.A = { level: 'High' };
    const s2 = await runDailyCheck(kv, { compute: fakeCompute(state), now: () => clock, maxMints: 1 });
    expect(s2).toMatchObject({ mints: 1, skippedMints: 1, notified: 2 }); // A for P1 and P2; B left for the next run
    expect((await getInbox(kv, 'P2')).items[0].changes[0]).toMatchObject({ kind: 'level', from: 'Low', to: 'High' });
    expect((await getInbox(kv, 'FREE')).items).toEqual([]);
  });
});

describe('cronAuthorized', () => {
  it('accepts only the exact bearer token', () => {
    expect(cronAuthorized('Bearer s3cret-value', 's3cret-value')).toBe(true);
    expect(cronAuthorized('Bearer s3cret-valuX', 's3cret-value')).toBe(false);
    expect(cronAuthorized('s3cret-value', 's3cret-value')).toBe(false);
    expect(cronAuthorized(null, 's3cret-value')).toBe(false);
  });
});

describe('runDailyCheck, one wallet failing', () => {
  it('the others still get their changes; the failed one is counted', async () => {
    for (const w of ['P1', 'P2']) {
      await grantPro(kv, w, `sig-${w}`, 30, () => clock);
      await addWatch(kv, w, 'pro', entry('A'), clock);
    }
    const state: Record<string, State> = { A: { level: 'Low' } };
    await runDailyCheck(kv, { compute: fakeCompute(state), now: () => clock });
    clock += 24 * HOUR;
    state.A = { level: 'High' };
    const set = kv.set.bind(kv);
    vi.spyOn(kv, 'set').mockImplementation(async (k, v, o) => {
      if (k === 'inbox:P1') throw new Error('kv down');
      return set(k, v, o);
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await runDailyCheck(kv, { compute: fakeCompute(state), now: () => clock })).toMatchObject({ wallets: 2, failedWallets: 1, notified: 1 });
    expect((await getInbox(kv, 'P2')).items).toHaveLength(1);
  });
});

describe('inbox under concurrency', () => {
  const item = (id: string, at: string) => ({ id, mint: 'M', name: null, symbol: null, at, since: 'x', changes: [] });

  it('marking read while an item is pushed keeps the item', async () => {
    const { pushInbox } = await import('./store');
    await pushInbox(kv, 'W', [item('old', '2026-12-07T00:00:00.000Z')], clock);
    const get = kv.get.bind(kv);
    vi.spyOn(kv, 'get').mockImplementation(async (k) => {
      const v = await get(k);
      await new Promise((r) => setTimeout(r, 5));
      return v;
    });
    await Promise.all([pushInbox(kv, 'W', [item('new', '2026-12-07T00:10:00.000Z')], clock + 1), markInboxRead(kv, 'W', clock)]);
    expect((await getInbox(kv, 'W')).items.map((i) => i.id)).toEqual(['new', 'old']);
  });

  it('two pushes at once both land', async () => {
    const { pushInbox } = await import('./store');
    const get = kv.get.bind(kv);
    vi.spyOn(kv, 'get').mockImplementation(async (k) => {
      const v = await get(k);
      await new Promise((r) => setTimeout(r, 5));
      return v;
    });
    await Promise.all([pushInbox(kv, 'W', [item('a', '2026-12-07T00:00:00.000Z')], clock), pushInbox(kv, 'W', [item('b', '2026-12-07T00:00:00.000Z')], clock)]);
    expect((await getInbox(kv, 'W')).items.map((i) => i.id).sort()).toEqual(['a', 'b']);
  });

  it('an item whose data is older than the last visit, but arrived after it, is unread', async () => {
    const { pushInbox } = await import('./store');
    const T = Date.parse('2026-12-07T06:00:00.000Z');
    await pushInbox(kv, 'W', [item('a', new Date(T).toISOString())], T);
    await markInboxRead(kv, 'W', T + 60_000);
    await pushInbox(kv, 'W', [item('b', new Date(T + 30_000).toISOString())], T + 120_000);
    expect(unreadCount(await getInbox(kv, 'W'))).toBe(1);
  });

  it('the read marker lives as long as the inbox: read items stay read when new ones keep arriving', async () => {
    const { pushInbox } = await import('./store');
    await pushInbox(kv, 'W', [item('a', new Date(clock).toISOString())], clock);
    await markInboxRead(kv, 'W', clock + 1);
    clock += 10 * 24 * HOUR;
    await pushInbox(kv, 'W', [item('b', new Date(clock).toISOString())], clock);
    clock += 5 * 24 * HOUR;
    expect(unreadCount(await getInbox(kv, 'W'))).toBe(1);
  });

  it('a token removed while it was checked does not get its baseline back', async () => {
    await addWatch(kv, 'W', 'free', entry('A'), clock);
    const quiet = fakeCompute({ A: { level: 'Low' } });
    const slow = (async (m: string) => {
      const r = await quiet(m);
      await removeWatch(kv, 'W', 'A'); // the user removes it mid-check
      return r;
    }) as unknown as typeof computeSignals;
    await refreshWallet(kv, 'W', { compute: slow, now: () => clock });
    expect(await kv.get('watchbase:W:A')).toBeNull();
  });
});

describe('Not rated in between', () => {
  it('Low, then Not rated (mint data missing), then Critical: the rise is reported', async () => {
    await addWatch(kv, 'W', 'free', entry('A'), clock);
    const state: Record<string, State> = { A: { level: 'Low' } };
    const run = () => refreshWallet(kv, 'W', { compute: fakeCompute(state), now: () => clock });
    await run();
    clock += 20 * 60_000;
    state.A = { level: 'Low', mint: 'missing' };
    expect((await run()).notified).toBe(0);
    expect((await watchView(kv, 'W', clock)).tokens[0].level).toBe('Not rated'); // what the last check showed
    clock += 20 * 60_000;
    state.A = { level: 'Critical', mint: 'critical' };
    expect((await run()).notified).toBe(1);
    const kinds = (await getInbox(kv, 'W')).items[0].changes.map((c) => (c.kind === 'level' ? `level ${c.from}->${c.to}` : c.kind === 'signal' ? `signal ${c.id}` : c.kind));
    expect(kinds).toEqual(['level Low->Critical', 'signal mint_authority']);
    const t = (await watchView(kv, 'W', clock)).tokens[0];
    expect(t.level).toBe('Critical');
    expect(t.why).toMatchObject({ rule: 'critical', drivers: [{ id: 'mint_authority', severity: 'critical' }] });
    // Not rated shows no reason
    clock += 20 * 60_000;
    state.A = { level: 'Low', mint: 'missing' };
    await run();
    expect((await watchView(kv, 'W', clock)).tokens[0].why).toBeUndefined();
  });
});

describe('list lifetime', () => {
  it('a Pro list nobody edits survives past 90 days while the daily check covers it', async () => {
    await grantPro(kv, 'P', 'sig', 400, () => clock);
    await addWatch(kv, 'P', 'pro', entry('A'), clock);
    const compute = fakeCompute({ A: { level: 'Low' } });
    for (let d = 0; d < 120; d++) {
      await runDailyCheck(kv, { compute, now: () => clock });
      clock += 24 * HOUR;
    }
    expect((await getWatch(kv, 'P')).mints).toHaveLength(1);
    expect(await kv.smembers('watch:pro')).toEqual(['P']);
  });

  it('opening the list keeps it; a list nobody uses still goes after 90 days', async () => {
    await addWatch(kv, 'F', 'free', entry('A'), clock);
    await addWatch(kv, 'G', 'free', entry('A'), clock);
    for (let d = 0; d < 120; d++) {
      clock += 24 * HOUR;
      if (d % 30 === 0) await watchView(kv, 'F', clock);
    }
    expect((await getWatch(kv, 'F')).mints).toHaveLength(1);
    expect((await getWatch(kv, 'G')).mints).toHaveLength(0);
  });
});

describe('nextBatch', () => {
  it('continues after the cursor and wraps, in sorted order', () => {
    const m = ['D', 'B', 'A', 'C', 'E'];
    expect(nextBatch(m, null, 2)).toEqual(['A', 'B']);
    expect(nextBatch(m, 'B', 2)).toEqual(['C', 'D']);
    expect(nextBatch(m, 'D', 2)).toEqual(['E', 'A']);
    expect(nextBatch(m, 'E', 2)).toEqual(['A', 'B']);
    expect(nextBatch(m, 'BB', 2)).toEqual(['C', 'D']); // the cursor's mint was removed: continue after where it was
    expect(nextBatch(m, 'A', 9)).toEqual(['A', 'B', 'C', 'D', 'E']); // all fit: everything, every run
  });
});

describe('runDailyCheck rotation', () => {
  it('cap 1, two tokens, three days: both are checked', async () => {
    await grantPro(kv, 'P', 'sig', 30, () => clock);
    await addWatch(kv, 'P', 'pro', entry('B'), clock);
    await addWatch(kv, 'P', 'pro', entry('A'), clock);
    const calls: string[] = [];
    const compute = fakeCompute({ A: { level: 'Low' }, B: { level: 'Low' } }, calls);
    for (let d = 0; d < 3; d++) {
      await runDailyCheck(kv, { compute, now: () => clock, maxMints: 1 });
      clock += 24 * HOUR;
    }
    expect(calls).toEqual(['A', 'B', 'A']);
  });
});
