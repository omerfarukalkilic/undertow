import { describe, expect, it } from 'vitest';
import type { TimelineEvent } from '@/lib/signals/events';
import type { Signal } from '@/lib/signals/types';
import { type Baseline, diffBaselines, toBaseline } from './diff';

const sig = (id: string, severity: Signal['severity'], status: Signal['status'] = 'ok'): Signal =>
  ({ id, status, severity, value: null, summary: `${id} is ${severity}`, evidence: ['E1'] }) as unknown as Signal;
const CRIT = [sig('mint_authority', 'none'), sig('freeze_authority', 'none'), sig('liquidity', 'none')];
const ev = (at: string, kind: TimelineEvent['kind'], severity?: TimelineEvent['severity'], origin: TimelineEvent['origin'] = 'code'): TimelineEvent => ({
  at,
  kind,
  magnitude: 1,
  summary: `${kind} at ${at}`,
  evidence: ['E2'],
  origin,
  ...(severity ? { severity } : {}),
});

const base = (over: Partial<Baseline> = {}): Baseline => ({ at: '2026-12-05T12:00:00.000Z', level: 'Medium', signals: {}, events: [], ...over });

describe('toBaseline', () => {
  it('keeps ok signals and code events, rates the level only when the critical checks ran', () => {
    const b = toBaseline({
      generatedAt: '2026-12-06T00:00:00.000Z',
      level: 'High',
      signals: [...CRIT, sig('gt_score', 'none', 'unavailable'), sig('event_large_sell', 'high')],
      timeline: [ev('2026-12-05T10:00:00.000Z', 'large_sell'), ev('2026-12-05T11:00:00.000Z', 'dev_sell', undefined, 'agent')],
    });
    expect(b.level).toBe('High');
    expect(Object.keys(b.signals)).toEqual(['mint_authority', 'freeze_authority', 'liquidity', 'event_large_sell']);
    expect(b.events).toEqual([{ at: '2026-12-05T10:00:00.000Z', kind: 'large_sell', severity: 'high', summary: 'large_sell at 2026-12-05T10:00:00.000Z', evidence: ['E2'] }]);
    expect(toBaseline({ generatedAt: 'x', level: 'Low', signals: [sig('liquidity', 'none')], timeline: [] }).level).toBe('Not rated');
  });
});

describe('diffBaselines', () => {
  it('no change → empty', () => {
    expect(diffBaselines(base(), base({ at: '2026-12-06T12:00:00.000Z' }))).toEqual([]);
  });

  it('level up is worse, down is better, to and from Not rated is a change', () => {
    expect(diffBaselines(base(), base({ level: 'High' }))).toEqual([{ kind: 'level', from: 'Medium', to: 'High', worse: true }]);
    expect(diffBaselines(base(), base({ level: 'Low' }))[0]).toMatchObject({ worse: false });
    expect(diffBaselines(base(), base({ level: 'Not rated' }))[0]).toMatchObject({ from: 'Medium', to: 'Not rated' });
  });

  it('severity changes only for signals both results checked, worse ones first by new severity, better ones last', () => {
    const s = (severity: Signal['severity']) => ({ severity, summary: `now ${severity}`, evidence: ['E3' as const] });
    const prev = base({ signals: { liquidity: s('none'), top10_share: s('none'), gt_score: s('high'), price_move: s('none') } });
    const cur = base({ signals: { liquidity: s('medium'), top10_share: s('critical'), gt_score: s('none'), holder_trend: s('high') } });
    const c = diffBaselines(prev, cur);
    expect(c.map((x) => (x.kind === 'signal' ? `${x.id}:${x.from}>${x.to}` : x.kind))).toEqual([
      'top10_share:none>critical',
      'liquidity:none>medium',
      'gt_score:high>none',
    ]);
    expect(c[0]).toMatchObject({ worse: true, summary: 'now critical', evidence: ['E3'] });
  });

  it('new events are those the earlier result did not have and that happened after it (1 h slack), worst first', () => {
    const old = { at: '2026-12-05T09:00:00.000Z', kind: 'large_sell' as const, severity: 'high' as const, summary: '', evidence: [] };
    const prev = base({ events: [old] });
    const cur = base({
      at: '2026-12-07T12:00:00.000Z',
      events: [
        old, // seen before
        { ...old, at: '2026-12-04T09:00:00.000Z' }, // not seen but older than prev (window moved): not new
        { ...old, at: '2026-12-05T11:30:00.000Z', severity: 'medium' }, // within the slack
        { ...old, at: '2026-12-06T08:00:00.000Z', kind: 'dev_sell', severity: 'critical' },
      ],
    });
    expect(diffBaselines(prev, cur).map((x) => x.kind === 'event' && `${x.event.kind}@${x.event.at}`)).toEqual([
      'dev_sell@2026-12-06T08:00:00.000Z',
      'large_sell@2026-12-05T11:30:00.000Z',
    ]);
  });

  it('orders level, worse signals, events, better signals', () => {
    const s = (severity: Signal['severity']) => ({ severity, summary: '', evidence: [] });
    const c = diffBaselines(
      base({ signals: { liquidity: s('high'), top10_share: s('none') } }),
      base({ level: 'High', signals: { liquidity: s('none'), top10_share: s('medium') }, events: [{ at: '2026-12-06T00:00:00.000Z', kind: 'dev_sell', severity: 'high', summary: '', evidence: [] }] }),
    );
    expect(c.map((x) => x.kind + (x.kind === 'signal' ? `:${x.id}` : ''))).toEqual(['level', 'signal:top10_share', 'event', 'signal:liquidity']);
  });
});
