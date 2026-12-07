import { describe, expect, it } from 'vitest';
import { fullDisplay, quickDisplay } from './risk-display';

describe('risk display', () => {
  it('a quick check never shows Low', () => {
    expect(quickDisplay({ level: 'Low' })).toEqual({ kind: 'no_flags' });
    for (const level of ['Medium', 'High', 'Critical'] as const) {
      expect(quickDisplay({ level })).toEqual({ kind: 'level', level, source: 'quick' });
    }
  });
  it('failed, no market, partial', () => {
    expect(quickDisplay(undefined).kind).toBe('failed');
    expect(quickDisplay({ level: 'High', error: true }).kind).toBe('failed');
    expect(quickDisplay({ level: null, noMarketData: true }).kind).toBe('no_market');
    expect(quickDisplay({ level: 'Low', partial: true }).kind).toBe('not_rated');
  });
  it('a full analysis shows its level, Low included', () => {
    expect(fullDisplay('Low')).toEqual({ kind: 'level', level: 'Low', source: 'analysed' });
    expect(fullDisplay(null)).toEqual({ kind: 'not_rated', source: 'analysed' });
  });
});
