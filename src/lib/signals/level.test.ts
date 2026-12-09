import { describe, expect, it } from 'vitest';
import { computeLevel, levelWhy } from './level';
import type { RiskLevel, Severity, Signal, SignalId } from './types';

const SEV: Severity[] = ['none', 'low', 'medium', 'high', 'critical'];
const sig = (id: SignalId, severity: Severity, status: Signal['status'] = 'ok'): Signal => ({ id, status, severity, value: null, summary: '', evidence: [] });

// the level rule as it was before levelWhy existed, kept verbatim as the reference
function reference(signals: Signal[]): RiskLevel {
  const RANK: Record<Severity, number> = { none: 0, low: 1, medium: 2, high: 3, critical: 4 };
  const ok = signals.filter((s) => s.status === 'ok');
  const max = ok.reduce((m, s) => Math.max(m, RANK[s.severity]), 0);
  const count = (sev: Severity) => ok.filter((s) => s.severity === sev).length;
  let rank = max >= 4 ? 3 : max === 3 ? 2 : max === 2 ? 1 : 0;
  if (count('medium') >= 3) rank = Math.max(rank, 2);
  const authorityHighs = ok.filter((s) => (s.id === 'mint_authority' || s.id === 'freeze_authority') && s.severity === 'high').length;
  if (count('high') - Math.max(0, authorityHighs - 1) >= 2) rank = 3;
  return (['Low', 'Medium', 'High', 'Critical'] as const)[rank];
}

describe('levelWhy', () => {
  it('gives the same level as the original rule for every severity mix of five signals, authorities included', () => {
    const ids: SignalId[] = ['mint_authority', 'freeze_authority', 'liquidity', 'top10_share', 'event_pump_dump'];
    let n = 0;
    for (let code = 0; code < SEV.length ** ids.length; code++) {
      let c = code;
      const signals = ids.map((id) => { const s = sig(id, SEV[c % 5]); c = Math.floor(c / 5); return s; });
      expect(levelWhy(signals).level).toBe(reference(signals));
      expect(computeLevel(signals)).toBe(reference(signals));
      n++;
    }
    expect(n).toBe(3125);
  });

  it('names the rule and the signals it counted', () => {
    expect(levelWhy([sig('event_pump_dump', 'critical'), sig('liquidity', 'high'), sig('pool_age', 'medium')])).toEqual({
      level: 'Critical', rule: 'critical', drivers: [{ id: 'event_pump_dump', severity: 'critical' }, { id: 'liquidity', severity: 'high' }],
    });
    const two = levelWhy([sig('liquidity', 'high'), sig('event_holder_spike', 'high'), sig('pool_age', 'medium')]);
    expect(two.rule).toBe('two_high');
    expect(two.level).toBe('Critical');
    expect(two.drivers.map((d) => d.id)).toEqual(['liquidity', 'event_holder_spike']);
  });

  it('open mint and freeze authority alone are one finding: High, by one_high', () => {
    const w = levelWhy([sig('mint_authority', 'high'), sig('freeze_authority', 'high'), sig('liquidity', 'low')]);
    expect(w).toMatchObject({ level: 'High', rule: 'one_high' });
    expect(w.drivers.map((d) => d.id)).toEqual(['mint_authority', 'freeze_authority']);
  });

  it('three mediums make High and are listed; two make Medium; nothing above low is Low with no drivers', () => {
    const three = levelWhy([sig('liquidity', 'medium'), sig('pool_age', 'medium'), sig('price_move', 'medium'), sig('gt_score', 'low')]);
    expect(three).toMatchObject({ level: 'High', rule: 'three_medium' });
    expect(three.drivers).toHaveLength(3);
    expect(levelWhy([sig('liquidity', 'medium'), sig('pool_age', 'medium')])).toMatchObject({ level: 'Medium', rule: 'medium' });
    expect(levelWhy([sig('liquidity', 'low'), sig('pool_age', 'none')])).toEqual({ level: 'Low', rule: 'none', drivers: [] });
  });

  it('ignores signals that were not checked or were unavailable', () => {
    const w = levelWhy([sig('event_pump_dump', 'critical', 'unavailable'), sig('liquidity', 'high', 'not_checked'), sig('pool_age', 'medium')]);
    expect(w).toEqual({ level: 'Medium', rule: 'medium', drivers: [{ id: 'pool_age', severity: 'medium' }] });
  });
});
