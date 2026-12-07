import type { RiskLevel } from '@/lib/signals/types';

/*
 * What a risk cell may say. A full analysis shows its level. A quick check (authorities and market data only) shows a
 * level only when it found one (a floor); finding nothing is never shown as Low.
 */
export type RiskDisplay =
  | { kind: 'level'; level: RiskLevel; source: 'analysed' | 'quick' }
  | { kind: 'not_rated'; source: 'analysed' | 'quick' }
  | { kind: 'no_flags' }
  | { kind: 'no_market' }
  | { kind: 'failed' };

export interface QuickLike {
  level: RiskLevel | null;
  noMarketData?: boolean;
  partial?: true;
  error?: true;
}

export function quickDisplay(it: QuickLike | undefined): RiskDisplay {
  if (!it || it.error) return { kind: 'failed' };
  if (it.noMarketData) return { kind: 'no_market' };
  if (it.partial || !it.level) return { kind: 'not_rated', source: 'quick' };
  if (it.level === 'Low') return { kind: 'no_flags' };
  return { kind: 'level', level: it.level, source: 'quick' };
}

export function fullDisplay(level: RiskLevel | null): RiskDisplay {
  return level ? { kind: 'level', level, source: 'analysed' } : { kind: 'not_rated', source: 'analysed' };
}
