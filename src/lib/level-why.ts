// Plain-language reasons for a risk level, written for someone new to crypto. Isomorphic: no server imports.
// Every sentence says what a signal means for a holder, never what anyone intended, and never what to do.
import type { LevelRule, LevelWhy } from '@/lib/signals/level';
import type { EventKind } from '@/lib/signals/events';
import type { SignalId, SnapshotSignalId } from '@/lib/signals/types';
import { signalLabel } from '@/lib/labels';

const SNAPSHOT_MEANING: Record<SnapshotSignalId, string> = {
  mint_authority: 'Someone can still create new tokens, which would shrink every holder’s share.',
  freeze_authority: 'Someone can still freeze wallets, so their owners could not sell or move this token.',
  top10_share: 'A few wallets own much of the supply. If one of them sells, the price can drop hard.',
  liquidity: 'Little money sits in the trading pools, so one sizeable sale can move the price a lot, and selling may be hard.',
  vol_liq_ratio: 'Far more is traded than the pools hold. Volume like this can be inflated by the same wallets trading back and forth.',
  buy_sell_imbalance: 'Selling far outweighs buying, which pushes the price down.',
  pool_age: 'The main trading pool is very new. New tokens often swing hard in their first days.',
  price_move: 'The price moved a lot in the last 24 hours.',
  fdv_liq_ratio: 'The token’s valuation is many times the money behind its trading, so that valuation rests on thin pools.',
  gt_score: 'GeckoTerminal’s own score for this token is low.',
  holder_trend: 'The number of wallets holding the token fell.',
  dev_holding: 'The wallet that created the token still holds a large share it could sell.',
  lp_locked: 'Little of the pool’s money is locked, so it could be taken out.',
};

const EVENT_MEANING: Record<EventKind, string> = {
  liquidity_drop: 'Money was taken out of the trading pool, which makes the price easier to move and selling harder.',
  holder_drop: 'Many wallets left the token in a short time.',
  holder_spike: 'A burst of new wallets arrived in a short time. Inflows this fast often reverse.',
  large_sell: 'A single sale was big next to the pool, enough to push the price down on its own.',
  repeated_sells: 'One wallet sold again and again in a short time.',
  volume_spike: 'One hour’s trading was many times the usual.',
  pump_dump: 'The price shot up and then fell most of the way back within days.',
  new_pool_drain: 'The price peaked and fell within hours of the pool opening.',
  dev_sell: 'The wallet that created the token sold some of it.',
};

/** What a signal means for a holder, in one plain sentence. */
export function signalMeaning(id: SignalId): string {
  return id.startsWith('event_') ? EVENT_MEANING[id.slice(6) as EventKind] ?? '' : SNAPSHOT_MEANING[id as SnapshotSignalId] ?? '';
}

const AUTH = new Set<SignalId>(['mint_authority', 'freeze_authority']);
const n = (k: number, word: string) => `${k} ${word} signal${k === 1 ? '' : 's'}`;

/** The rule in one short line, e.g. "2 high signals. Two independent high signals make Critical." */
export function ruleText(why: Pick<LevelWhy, 'rule' | 'drivers'>): string {
  const count = (sev: string) => why.drivers.filter((d) => d.severity === sev).length;
  const r: LevelRule = why.rule;
  switch (r) {
    case 'critical':
      return `${n(count('critical'), 'critical')}. Any critical signal makes Critical.`;
    case 'two_high':
      return `${n(count('high'), 'high')}. Two independent high signals make Critical.`;
    case 'one_high':
      return why.drivers.length > 1 && why.drivers.every((d) => AUTH.has(d.id))
        ? 'Mint and freeze authority are both open. Together they count as one high signal, which makes High.'
        : `${n(count('high'), 'high')}. A high signal makes High.`;
    case 'three_medium':
      return `${n(count('medium'), 'medium')}. Three or more make High.`;
    case 'medium':
      return `${n(count('medium'), 'medium')}. A medium signal makes Medium.`;
    case 'none':
      return 'No checked signal is above low.';
  }
}

/** Short form for a table cell: "2 high: Pump and dump, Holder spikes". */
export function driversShort(why: Pick<LevelWhy, 'rule' | 'drivers'>, max = 2): string {
  if (!why.drivers.length) return '';
  const top = why.drivers[0].severity;
  const k = why.drivers.filter((d) => d.severity === top).length;
  const names = why.drivers.slice(0, max).map((d) => signalLabel(d.id).label);
  const more = why.drivers.length - names.length;
  return `${k} ${top}: ${names.join(', ')}${more > 0 ? ` +${more}` : ''}`;
}
