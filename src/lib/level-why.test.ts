import { describe, expect, it } from 'vitest';
import { driversShort, ruleText, signalMeaning } from './level-why';
import { SNAPSHOT_LABEL, EVENT_LABEL } from './labels';
import type { SignalId } from './signals/types';

const ALL: SignalId[] = [...Object.keys(SNAPSHOT_LABEL), ...Object.keys(EVENT_LABEL).map((k) => `event_${k}`)] as SignalId[];

describe('level-why copy', () => {
  it('every signal has a plain meaning with no advice and no accusation', () => {
    for (const id of ALL) {
      const m = signalMeaning(id);
      expect(m.length, id).toBeGreaterThan(20);
      expect(m, id).not.toMatch(/\byou should\b|\b(buy|sell|hold) (now|it|this token)\b|\bavoid\b|\bscam|\brug\b|\bfraud|\bmanipulat|\bsafe\b/i);
    }
  });

  it('states each rule', () => {
    expect(ruleText({ rule: 'two_high', drivers: [{ id: 'liquidity', severity: 'high' }, { id: 'event_holder_spike', severity: 'high' }] })).toBe('2 high signals. Two independent high signals make Critical.');
    expect(ruleText({ rule: 'one_high', drivers: [{ id: 'mint_authority', severity: 'high' }, { id: 'freeze_authority', severity: 'high' }] })).toMatch(/count as one high signal/);
    expect(ruleText({ rule: 'critical', drivers: [{ id: 'event_pump_dump', severity: 'critical' }, { id: 'liquidity', severity: 'high' }] })).toBe('1 critical signal. Any critical signal makes Critical.');
    expect(ruleText({ rule: 'none', drivers: [] })).toBe('No checked signal is above low.');
  });

  it('short form names the top drivers', () => {
    expect(driversShort({ rule: 'two_high', drivers: [{ id: 'event_pump_dump', severity: 'high' }, { id: 'event_holder_spike', severity: 'high' }, { id: 'liquidity', severity: 'high' }] })).toBe('3 high: Pump and dump, Holder spikes +1');
    expect(driversShort({ rule: 'none', drivers: [] })).toBe('');
  });
});
