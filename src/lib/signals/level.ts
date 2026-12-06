import type { RiskLevel, Severity, Signal } from './types';

const RANK: Record<Severity, number> = { none: 0, low: 1, medium: 2, high: 3, critical: 4 };

export function computeLevel(signals: Signal[]): RiskLevel {
  const ok = signals.filter((s) => s.status === 'ok');
  const max = ok.reduce((m, s) => Math.max(m, RANK[s.severity]), 0);
  const count = (sev: Severity) => ok.filter((s) => s.severity === sev).length;

  let rank = max >= 4 ? 3 : max === 3 ? 2 : max === 2 ? 1 : 0; // 0 Low .. 3 Critical
  if (count('medium') >= 3) rank = Math.max(rank, 2);
  if (count('high') >= 2) rank = 3;
  return (['Low', 'Medium', 'High', 'Critical'] as const)[rank];
}
