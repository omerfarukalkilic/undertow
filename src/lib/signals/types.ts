import type { EvidenceId } from '@/lib/evidence';
import type { EventKind } from './events';

export type Severity = 'none' | 'low' | 'medium' | 'high' | 'critical';
export type RiskLevel = 'Low' | 'Medium' | 'High' | 'Critical';

export type SnapshotSignalId =
  | 'mint_authority'
  | 'freeze_authority'
  | 'top10_share'
  | 'liquidity'
  | 'vol_liq_ratio'
  | 'buy_sell_imbalance'
  | 'pool_age'
  | 'price_move'
  | 'fdv_liq_ratio'
  | 'gt_score'
  | 'holder_trend'
  | 'dev_holding'
  | 'lp_locked';

export type SignalId = SnapshotSignalId | `event_${EventKind}`;

export interface Signal {
  id: SignalId;
  status: 'ok' | 'not_checked' | 'unavailable';
  severity: Severity;
  value: number | boolean | null;
  summary: string;
  evidence: EvidenceId[];
  // every number the summary prints, unrounded: becomes citable fields of the derived evidence
  details?: Record<string, number>;
}
