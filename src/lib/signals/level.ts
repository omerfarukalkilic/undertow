import type { RiskLevel, Severity, Signal } from './types';

const AUTHORITY: ReadonlySet<string> = new Set(['mint_authority', 'freeze_authority']);
const RANK: Record<Severity, number> = { none: 0, low: 1, medium: 2, high: 3, critical: 4 };

export function computeLevel(signals: Signal[]): RiskLevel {
  const ok = signals.filter((s) => s.status === 'ok');
  const max = ok.reduce((m, s) => Math.max(m, RANK[s.severity]), 0);
  const count = (sev: Severity) => ok.filter((s) => s.severity === sev).length;

  let rank = max >= 4 ? 3 : max === 3 ? 2 : max === 2 ? 1 : 0; // 0 Low .. 3 Critical
  if (count('medium') >= 3) rank = Math.max(rank, 2);
  // two independent highs escalate to Critical. Open mint and freeze authorities are one finding (the issuer keeps
  // control, as USDC/USDT do on purpose): together they count as one high, so they alone make High, not Critical
  const authorityHighs = ok.filter((s) => AUTHORITY.has(s.id) && s.severity === 'high').length;
  if (count('high') - Math.max(0, authorityHighs - 1) >= 2) rank = 3;
  return (['Low', 'Medium', 'High', 'Critical'] as const)[rank];
}
