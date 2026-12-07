import { describe, expect, it } from 'vitest';
import qrbtc from '@/fixtures/cases/qrbtc.json';
import type { AnalysisResult } from '@/lib/analyze';
import { reportCard } from './card';

const result = qrbtc as unknown as AnalysisResult;

describe('reportCard', () => {
  it('shows the level and the two most severe code-detected events, never AI text', () => {
    const agent = { at: '2026-12-07T10:00:00Z', kind: 'large_sell' as const, magnitude: 1, summary: 'AGENT TEXT', evidence: [], origin: 'agent' as const };
    const card = reportCard({ ...result, timeline: [...result.timeline, agent] }, 'f');
    expect(card.level).toBe('Critical');
    expect(card.lines).toHaveLength(2);
    expect(card.lines.join(' ')).not.toContain('AGENT TEXT');
    // both critical events (dev sell, new pool drain) outrank the high and medium ones
    expect(card.lines.every((l) => /Developer wallet|Pump and dump/.test(l))).toBe(true);
  });

  it('says Not rated when a critical check is missing, and uses the headline when given', () => {
    const signals = result.signals.map((s) => (s.id === 'mint_authority' ? { ...s, status: 'unavailable' as const } : s));
    expect(reportCard({ ...result, signals }, 'f').level).toBe('Not rated');
    expect(reportCard(result, 'f', 'Headline').lines).toEqual(['Headline']);
  });
});
