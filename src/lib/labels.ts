// Human-readable labels for UI rendering of engine enums. Isomorphic, types only from server modules.
import type { RejectReason } from '@/lib/agent/report-schema';
import type { Availability, AvailabilityKey } from '@/lib/collect';
import type { GlossaryKey } from '@/lib/glossary';
import type { EventKind } from '@/lib/signals/events';
import type { Severity, Signal, SignalId, SnapshotSignalId } from '@/lib/signals/types';

export const SNAPSHOT_LABEL: Record<SnapshotSignalId, { label: string; term?: GlossaryKey }> = {
  mint_authority: { label: 'Mint authority', term: 'mint authority' },
  freeze_authority: { label: 'Freeze authority', term: 'freeze authority' },
  top10_share: { label: 'Top 10 holder share', term: 'holder' },
  liquidity: { label: 'Liquidity', term: 'liquidity' },
  vol_liq_ratio: { label: 'Volume to liquidity', term: 'wash trading' },
  buy_sell_imbalance: { label: 'Buy and sell balance' },
  pool_age: { label: 'Pool age' },
  price_move: { label: 'Price move, 24h' },
  fdv_liq_ratio: { label: 'FDV to liquidity', term: 'FDV' },
  gt_score: { label: 'GeckoTerminal score' },
  holder_trend: { label: 'Holder trend', term: 'holder' },
  dev_holding: { label: 'Developer holding' },
  lp_locked: { label: 'Locked liquidity', term: 'liquidity' },
};

export const EVENT_LABEL: Record<EventKind, string> = {
  liquidity_drop: 'Liquidity pulls',
  holder_drop: 'Holder drops',
  holder_spike: 'Holder spikes',
  large_sell: 'Large sells',
  repeated_sells: 'Repeated sells',
  volume_spike: 'Volume spikes',
  pump_dump: 'Pump and dump',
  new_pool_drain: 'New pool drain',
  dev_sell: 'Developer sells',
};

export function signalLabel(id: SignalId): { label: string; term?: GlossaryKey } {
  if (id.startsWith('event_')) return { label: EVENT_LABEL[id.slice(6) as EventKind] ?? id };
  return SNAPSHOT_LABEL[id as SnapshotSignalId] ?? { label: id };
}

export const SEVERITY_LABEL: Record<Severity, string> = {
  none: 'No concern',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
};

/** Status text for a signal row; never blank (controller ruling 2). */
export function signalStatusText(s: Pick<Signal, 'status' | 'severity'>): string {
  if (s.status === 'not_checked') return 'Not checked';
  if (s.status === 'unavailable') return 'Unavailable (data source or API plan)';
  return SEVERITY_LABEL[s.severity];
}

export const REJECT_LABEL: Record<RejectReason, string> = {
  unknown_evidence: 'Cites evidence that does not exist',
  value_mismatch: 'A figure does not match its evidence',
  unbacked_number: 'Contains a number with no cited source',
  invalid_event: 'Event date or size could not be verified',
  no_evidence: 'Cites no evidence',
  advice: 'Reads as buy, sell or hold advice',
  level_conflict: 'Contradicts the computed risk level',
  accusation: 'Accuses someone of wrongdoing the data cannot show',
};

export const SOURCE_LABEL: Record<AvailabilityKey, string> = {
  pools: 'Pools',
  info: 'Token info',
  topHolders: 'Top holders',
  holdersHistory: 'Holder history',
  trades: 'Trades',
  ohlcv: 'Price candles',
  mintInfo: 'Mint account (Solana RPC)',
  poolDetails: 'Pool details',
  devTrades: 'Developer trades',
};

export const AVAILABILITY_LABEL: Record<Availability, string> = {
  ok: 'Available',
  plan: 'Not on our CoinGecko API plan',
  not_found: 'No data for this token',
  error: 'Source failed',
  skipped: 'Not checked',
};
