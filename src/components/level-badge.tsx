import type { RiskLevel } from '@/lib/signals/types';

// Color is never the only signal: the label always names the level.
const tone = {
  Low: { pill: 'bg-low-bg text-low', mark: 'bg-low-bar' },
  Medium: { pill: 'bg-medium-bg text-medium', mark: 'bg-medium-bar' },
  High: { pill: 'bg-high-bg text-high', mark: 'bg-high-bar' },
  Critical: { pill: 'bg-critical-bg text-critical', mark: 'bg-critical-bar' },
} as const satisfies Record<RiskLevel, { pill: string; mark: string }>;

export function LevelBadge({ level, size = 'md' }: { level: RiskLevel; size?: 'sm' | 'md' }) {
  const t = tone[level];
  const sz = size === 'md' ? 'px-3 py-1.5 text-sm' : 'px-2 py-0.5 text-xs';
  return (
    <span className={`inline-flex items-center gap-2 rounded-md font-semibold tracking-wide whitespace-nowrap ${t.pill} ${sz}`}>
      <span aria-hidden="true" className={`size-2.5 shrink-0 ${t.mark}`} />
      {level.toUpperCase()} RISK
    </span>
  );
}

/** Gutter bar color per severity; 'unrated' for agent events (the agent cannot set severity). */
export const SEVERITY_BAR = {
  none: 'bg-rule',
  low: 'bg-low-bar',
  medium: 'bg-medium-bar',
  high: 'bg-high-bar',
  critical: 'bg-critical-bar',
  unrated: 'bg-border',
} as const;
