import { describe, expect, it } from 'vitest';
import type { Signal } from '@/lib/signals/types';
import { AI_RETRY_COOLDOWN_MS, checkCoverage, retryAvailableAt } from './report-state';

const sig = (id: string, status: Signal['status']): Signal => ({ id, status, severity: 'none', value: null, summary: '', evidence: [] }) as unknown as Signal;

describe('checkCoverage', () => {
  it('counts ok signals against all signals', () => {
    const c = checkCoverage([sig('liquidity', 'ok'), sig('mint_authority', 'ok'), sig('freeze_authority', 'ok'), sig('gt_score', 'unavailable')]);
    expect(c).toEqual({ checked: 3, total: 4, authorityMissing: false, rated: true, missing: ['GeckoTerminal score'], criticalMissing: [] });
  });

  it('is not rated when mint/freeze authority or the pool list (liquidity) could not be checked', () => {
    const base = [sig('liquidity', 'ok'), sig('mint_authority', 'ok'), sig('freeze_authority', 'ok')];
    expect(checkCoverage(base).rated).toBe(true);
    expect(checkCoverage([sig('liquidity', 'unavailable'), base[1], base[2]]).rated).toBe(false);
    expect(checkCoverage([base[0], sig('mint_authority', 'unavailable'), base[2]]).rated).toBe(false);
    expect(checkCoverage([base[0], base[1], sig('freeze_authority', 'not_checked')]).rated).toBe(false);
    expect(checkCoverage([base[1], base[2]])).toMatchObject({ rated: false, criticalMissing: ['Liquidity'] }); // absent counts as not checked
  });

  it('lists what could not be checked by label, in signal order', () => {
    const c = checkCoverage([sig('dev_holding', 'unavailable'), sig('liquidity', 'ok'), sig('holder_trend', 'not_checked')]);
    expect(c.missing).toEqual(['Developer holding', 'Holder trend']);
  });

  it('flags missing mint or freeze authority checks', () => {
    expect(checkCoverage([sig('mint_authority', 'unavailable'), sig('freeze_authority', 'ok')]).authorityMissing).toBe(true);
    expect(checkCoverage([sig('mint_authority', 'ok'), sig('freeze_authority', 'not_checked')]).authorityMissing).toBe(true);
    expect(checkCoverage([sig('liquidity', 'ok')]).authorityMissing).toBe(true); // absent counts as not checked
  });
});

describe('retryAvailableAt', () => {
  const at = '2026-12-06T12:00:00.000Z';
  it('cached ai_unavailable results can be retried 60 s after generation', () => {
    expect(AI_RETRY_COOLDOWN_MS).toBe(60_000);
    expect(retryAvailableAt({ report: null, reportError: 'ai_unavailable', generatedAt: at })).toBe(Date.parse(at) + 60_000);
  });
  it('null when there is nothing to retry or the timestamp is bad', () => {
    expect(retryAvailableAt({ report: null, reportError: 'budget_exhausted', generatedAt: at })).toBeNull();
    expect(retryAvailableAt({ report: {} as never, generatedAt: at })).toBeNull();
    expect(retryAvailableAt({ report: null, reportError: 'ai_unavailable', generatedAt: 'nope' })).toBeNull();
  });
});
