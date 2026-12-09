import { describe, expect, it } from 'vitest';
import type { AnalysisResult } from '@/lib/analyze';
import jesus from '@/fixtures/cases/jesus.json';
import jup from '@/fixtures/cases/jup.json';
import { CARD_SHARE, cardBox, deepEvents, depthScene, placeCards, SCENE_H, SCENE_W, SCENE_WIDTHS, type SceneEvent } from './depth-scene';

const J = jesus as unknown as AnalysisResult;

describe('depthScene (So Did Jesus case)', () => {
  const s = depthScene(J)!;

  it('takes the big numbers from the pump_dump event, unchanged', () => {
    const pump = J.timeline.find((e) => e.kind === 'pump_dump')!;
    expect(s.risePct).toBe(pump.details!.risePct);
    expect(s.dropPct).toBe(pump.details!.dropPct);
    expect(s.dropHours).toBe(69);
    expect(s.poolAgeHours).toBeCloseTo(11.46, 2);
    expect(s.peak.at).toBe(pump.at);
  });

  it('shows the worst event of each kind, medium and above, with its own summary, in time order; pump_dump is the surface', () => {
    const kinds = s.events.map((e) => e.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
    expect(kinds).toEqual(['volume_spike', 'new_pool_drain', 'holder_spike', 'holder_drop', 'large_sell']);
    for (const e of s.events) expect(J.timeline.some((t) => t.summary === e.summary && t.at === e.at)).toBe(true);
    expect(s.events.find((e) => e.kind === 'holder_drop')!.summary).toContain('6,810 to 5,466');
    expect(s.events.find((e) => e.kind === 'large_sell')!.summary).toContain('7% of pool liquidity');
    expect(s.recorded).toBe(J.timeline.filter((e) => e.origin === 'code').length);
  });

  it('depth follows severity: critical deepest, all below the waterline; price stays above it', () => {
    const y = (k: string) => s.events.find((e) => e.kind === k)!.depthY;
    expect(y('new_pool_drain')).toBeGreaterThan(y('holder_spike'));
    expect(y('holder_spike')).toBeGreaterThan(y('volume_spike'));
    for (const e of s.events) {
      expect(e.depthY).toBeGreaterThan(s.waterline);
      expect(e.surfaceY).toBeLessThan(s.waterline);
      expect(e.x).toBeGreaterThanOrEqual(0);
      expect(e.x).toBeLessThanOrEqual(SCENE_W);
    }
  });

  it('cards stay inside the scene and never overlap within a lane', () => {
    for (const c of s.cards) {
      expect(c.left).toBeGreaterThanOrEqual(0);
      expect(c.left + CARD_SHARE * 100).toBeLessThanOrEqual(100.01);
      expect(c.top).toBeLessThan(100);
    }
    for (const a of s.cards) for (const b of s.cards) if (a !== b && a.severity === b.severity) expect(Math.abs(a.left - b.left)).toBeGreaterThanOrEqual(CARD_SHARE * 100);
    expect(s.cards.flatMap((c) => c.events)).toHaveLength(s.events.length);
    // no card covers another, in any lane (estimated heights)
    for (const a of s.cards) for (const b of s.cards) {
      if (a === b) continue;
      const [al, at, ar, ab] = cardBox(a), [bl, bt, br, bb] = cardBox(b);
      expect(al < br && bl < ar && at < bb && bt < ab).toBe(false);
    }
  });
});

describe('depthScene at wider widths', () => {
  it.each(SCENE_WIDTHS.slice(1))('width %i: same height and events, longer time axis, cards inside and apart', (w) => {
    const narrow = depthScene(J)!, s = depthScene(J, w)!;
    expect(s.width).toBe(w);
    expect(s.cardShare * w).toBeCloseTo(CARD_SHARE * SCENE_W, 6);
    expect(s.events.map((e) => [e.kind, e.depthY, e.surfaceY])).toEqual(narrow.events.map((e) => [e.kind, e.depthY, e.surfaceY]));
    expect(s.peak.x).toBeGreaterThan(narrow.peak.x);
    for (const e of s.events) expect(e.x).toBeLessThanOrEqual(w);
    for (const c of s.cards) {
      expect(c.left).toBeGreaterThanOrEqual(0);
      expect(c.left + s.cardShare * 100).toBeLessThanOrEqual(100.01);
    }
    expect(s.cards.flatMap((c) => c.events)).toHaveLength(s.events.length);
    for (const a of s.cards) for (const b of s.cards) {
      if (a === b) continue;
      const [al, at, ar, ab] = cardBox(a, w), [bl, bt, br, bb] = cardBox(b, w);
      expect(al < br && bl < ar && at < bb && bt < ab).toBe(false);
    }
  });
});

describe('placeCards', () => {
  const ev = (x: number, severity: SceneEvent['severity']): SceneEvent => ({ at: 'T', kind: 'large_sell', severity, summary: 's', x, surfaceY: 10, depthY: 400 });
  it('merges close events in one lane but never across lanes', () => {
    const cards = placeCards([ev(100, 'medium'), ev(150, 'medium'), ev(150, 'high'), ev(700, 'medium')]);
    expect(cards.map((c) => [c.severity, c.events.length])).toEqual([['medium', 2], ['high', 1], ['medium', 1]]);
  });
  it('flips a card left of its event near the right edge', () => {
    const [c] = placeCards([ev(SCENE_W - 10, 'medium')]);
    expect(c.left + CARD_SHARE * 100).toBeLessThan(100);
    expect(c.top).toBeCloseTo(((400 - 14) / SCENE_H) * 100, 1);
  });
});

describe('deepEvents / no pump', () => {
  it('ignores agent events and low ones', () => {
    expect(deepEvents([{ at: '2026-01-01T00:00:00Z', kind: 'large_sell', magnitude: 1, summary: 'x', evidence: [], origin: 'agent', severity: 'high' }])).toEqual([]);
  });
  it('a case without a pump_dump has no scene', () => {
    expect(depthScene(jup as unknown as AnalysisResult)).toBeNull();
  });
});
