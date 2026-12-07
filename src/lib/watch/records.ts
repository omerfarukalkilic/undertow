// Evidence kept with a watchlist notification: the records the change was detected from, as they were at the check.
// The token's report may come from another time; these let the notification stand on its own. Pure, isomorphic.
import type { Evidence } from '@/lib/evidence';
import type { Change } from '@/lib/revisit/diff';

export interface SavedRecord {
  id: string;
  source: string;
  label: string;
  fetchedAt: string;
  /** rows of a list record (trades, candles, holders): those nearest the event, or the first few */
  items?: unknown[];
  /** a small non-list record (derived figures) */
  value?: unknown;
  /** rows of the original record not kept */
  omitted?: number;
}

const MAX_ROWS = 5;
const MAX_CHARS = 2_500; // per record, serialized
const MAX_RECORDS = 3; // per change

/** Key of the records for one change: per event (kind and time) or per signal. A level change has none of its own. */
export function changeKey(c: Change): string | null {
  if (c.kind === 'event') return `event:${c.event.kind}@${c.event.at}`;
  if (c.kind === 'signal') return `signal:${c.id}`;
  return null;
}

const rowTime = (r: unknown): number | null => {
  const t = (r as { t?: unknown } | null)?.t;
  return typeof t === 'number' ? t : null;
};

/** One evidence record cut to size: list rows nearest `at` (or the first ones), small values as they are. */
export function slimRecord(ev: Evidence, at?: string): SavedRecord {
  const base = { id: ev.id, source: ev.source, label: ev.label, fetchedAt: ev.fetchedAt };
  const v = ev.value as { items?: unknown } | null;
  if (v && typeof v === 'object' && Array.isArray(v.items)) {
    const target = at ? Date.parse(at) : NaN;
    let rows = v.items;
    if (!Number.isNaN(target) && rows.some((r) => rowTime(r) !== null)) {
      rows = [...rows].filter((r) => rowTime(r) !== null).sort((a, b) => Math.abs(rowTime(a)! - target) - Math.abs(rowTime(b)! - target));
    }
    let n = Math.min(MAX_ROWS, rows.length);
    while (n > 0 && JSON.stringify(rows.slice(0, n)).length > MAX_CHARS) n -= 1;
    return { ...base, items: rows.slice(0, n), omitted: v.items.length - n };
  }
  return JSON.stringify(ev.value ?? null).length <= MAX_CHARS ? { ...base, value: ev.value } : { ...base, omitted: 1 };
}

/** The saved records for each event and signal of a check, keyed by changeKey. */
export function recordsForCheck(
  events: Array<{ kind: string; at: string; evidence: readonly string[] }>,
  signals: Record<string, { evidence: readonly string[] }>,
  get: (id: string) => Evidence | undefined,
): Record<string, SavedRecord[]> {
  const pick = (ids: readonly string[], at?: string) =>
    ids
      .map(get)
      .filter((e): e is Evidence => !!e)
      // derived figures first: they hold the numbers the summary printed
      .sort((a, b) => Number(b.source.startsWith('derived:')) - Number(a.source.startsWith('derived:')))
      .slice(0, MAX_RECORDS)
      .map((e) => slimRecord(e, at));
  const out: Record<string, SavedRecord[]> = {};
  for (const e of events) out[`event:${e.kind}@${e.at}`] = pick(e.evidence, e.at);
  for (const [id, s] of Object.entries(signals)) out[`signal:${id}`] = pick(s.evidence);
  return out;
}

/** The records of these changes only (what one notification keeps). */
export function recordsForChanges(changes: Change[], all: Record<string, SavedRecord[]> | undefined): Record<string, SavedRecord[]> {
  const out: Record<string, SavedRecord[]> = {};
  for (const c of changes) {
    const k = changeKey(c);
    if (k && all?.[k]?.length) out[k] = all[k];
  }
  return out;
}

/** Solana transaction hash of a trade row, when it has one (for an explorer link). */
export function txHashOf(row: unknown): string | null {
  const h = (row as { txHash?: unknown } | null)?.txHash;
  return typeof h === 'string' && /^[1-9A-HJ-NP-Za-km-z]{43,90}$/.test(h) ? h : null;
}
