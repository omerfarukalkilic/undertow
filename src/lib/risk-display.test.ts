import { describe, expect, it } from 'vitest';
import { checkedAgo, fullDisplay, isRiskGroup, quickDisplay, riskGroup } from './risk-display';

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

describe('risk groups (Markets filter)', () => {
  it('a quick check never lands in Low; an analysed Low does', () => {
    expect(riskGroup(quickDisplay({ level: 'Low' }))).toBe('no_flags');
    expect(riskGroup({ kind: 'level', level: 'Low', source: 'quick' })).toBe('no_flags');
    expect(riskGroup(fullDisplay('Low'))).toBe('low');
    expect(riskGroup(quickDisplay({ level: 'Critical' }))).toBe('critical');
    expect(riskGroup(fullDisplay('High'))).toBe('high');
  });
  it('not rated, no market and failed', () => {
    expect(riskGroup(fullDisplay(null))).toBe('not_rated');
    expect(riskGroup(quickDisplay({ level: 'High', partial: true }))).toBe('not_rated');
    expect(riskGroup(quickDisplay({ level: null, noMarketData: true }))).toBeNull();
    expect(riskGroup(quickDisplay(undefined))).toBeNull();
  });
  it('only known groups pass the URL check', () => {
    expect(isRiskGroup('critical')).toBe(true);
    expect(isRiskGroup('Critical')).toBe(false);
    expect(isRiskGroup(['critical'])).toBe(false);
    expect(isRiskGroup(undefined)).toBe(false);
  });
  it('check age against the list time', () => {
    const now = Date.parse('2026-12-08T12:00:00Z');
    expect(checkedAgo('2026-12-08T11:59:40Z', now)).toBe('just now');
    expect(checkedAgo('2026-12-08T12:00:30Z', now)).toBe('just now');
    expect(checkedAgo('2026-12-08T11:56:00Z', now)).toBe('4 min ago');
    expect(checkedAgo('2026-12-08T09:30:00Z', now)).toBe('2 h ago');
    expect(checkedAgo(undefined, now)).toBeNull();
  });
});
