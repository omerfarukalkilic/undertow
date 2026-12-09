import type { RiskLevel, Severity, Signal, SignalId } from './types';

const AUTHORITY: ReadonlySet<string> = new Set(['mint_authority', 'freeze_authority']);
const RANK: Record<Severity, number> = { none: 0, low: 1, medium: 2, high: 3, critical: 4 };

/**
 * Which rule set the level, and the signals it counted. The level and its reason come from one function, so the
 * reason shown next to a badge can never disagree with the badge.
 * - critical: at least one critical signal
 * - two_high: two independent high signals (open mint and freeze authority together count as one)
 * - one_high: one high signal (or only the mint and freeze authority pair)
 * - three_medium: three or more medium signals and no high one
 * - medium: one or two medium signals
 * - none: nothing above low
 */
export type LevelRule = 'critical' | 'two_high' | 'one_high' | 'three_medium' | 'medium' | 'none';

export interface LevelWhy {
  level: RiskLevel;
  rule: LevelRule;
  /** the signals the rule counted, most severe first; small enough to cache with a quick check */
  drivers: Array<{ id: SignalId; severity: Severity }>;
}

export function levelWhy(signals: readonly Pick<Signal, 'id' | 'status' | 'severity'>[]): LevelWhy {
  const ok = signals.filter((s) => s.status === 'ok');
  const max = ok.reduce((m, s) => Math.max(m, RANK[s.severity]), 0);
  const at = (sev: Severity) => ok.filter((s) => s.severity === sev);
  const pick = (...sev: Severity[]) =>
    ok
      .filter((s) => sev.includes(s.severity))
      .sort((a, b) => RANK[b.severity] - RANK[a.severity])
      .map((s) => ({ id: s.id, severity: s.severity }));

  let rank = max >= 4 ? 3 : max === 3 ? 2 : max === 2 ? 1 : 0; // 0 Low .. 3 Critical
  let rule: LevelRule = max >= 4 ? 'critical' : max === 3 ? 'one_high' : max === 2 ? 'medium' : 'none';
  if (at('medium').length >= 3 && rank < 2) {
    rank = 2;
    rule = 'three_medium';
  }
  // two independent highs escalate to Critical. Open mint and freeze authorities are one finding (the issuer keeps
  // control, as USDC/USDT do on purpose): together they count as one high, so they alone make High, not Critical
  const highs = at('high');
  const authorityHighs = highs.filter((s) => AUTHORITY.has(s.id)).length;
  if (highs.length - Math.max(0, authorityHighs - 1) >= 2 && rank < 3) {
    rank = 3;
    rule = 'two_high';
  }
  const drivers =
    rule === 'critical' ? pick('critical', 'high') : rule === 'two_high' || rule === 'one_high' ? pick('high') : rule === 'none' ? [] : pick('medium');
  return { level: (['Low', 'Medium', 'High', 'Critical'] as const)[rank], rule, drivers };
}

export function computeLevel(signals: Signal[]): RiskLevel {
  return levelWhy(signals).level;
}
