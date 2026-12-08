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

/**
 * The Markets level filter. A Low group exists only for full analyses: a quick check that found nothing is "No flags
 * yet", never Low. Tokens without market data or with a failed check belong to no group (they still count in All).
 */
export type RiskGroup = 'critical' | 'high' | 'medium' | 'low' | 'no_flags' | 'not_rated';

export const RISK_GROUPS: ReadonlyArray<{ id: RiskGroup; label: string }> = [
  { id: 'critical', label: 'Critical' },
  { id: 'high', label: 'High' },
  { id: 'medium', label: 'Medium' },
  { id: 'low', label: 'Low (analysed)' },
  { id: 'no_flags', label: 'No flags yet' },
  { id: 'not_rated', label: 'Not rated' },
];

export const isRiskGroup = (v: unknown): v is RiskGroup => RISK_GROUPS.some((g) => g.id === v);

export function riskGroup(d: RiskDisplay): RiskGroup | null {
  switch (d.kind) {
    case 'level':
      return d.level === 'Low' && d.source === 'quick' ? 'no_flags' : (d.level.toLowerCase() as RiskGroup);
    case 'no_flags':
      return 'no_flags';
    case 'not_rated':
      return 'not_rated';
    default:
      return null;
  }
}

/** "just now", "4 min ago", "2 h ago": how old a check is, measured against the list's own fetch time. */
export function checkedAgo(at: string | undefined, now: number): string | null {
  const t = at ? Date.parse(at) : NaN;
  if (!Number.isFinite(t)) return null;
  const min = Math.floor((now - t) / 60_000);
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ago`;
}
