import type { TimelineEvent } from './events';
import type { Severity, Signal } from './types';

const RANK: Record<Severity, number> = { none: 0, low: 1, medium: 2, high: 3, critical: 4 };

/** The event's own rating; results cached before events carried one fall back to the worst of their kind. */
export function eventSeverity(e: TimelineEvent, signals: Signal[]): Severity {
  return e.severity ?? signals.find((s) => s.id === `event_${e.kind}` && s.status === 'ok')?.severity ?? 'none';
}

/** Index of the event to open first: the most severe code event (agent events rank last); the latest wins a tie. */
export function featuredEvent(events: TimelineEvent[], signals: Signal[]): number {
  const rank = (e: TimelineEvent) => (e.origin === 'agent' ? -1 : RANK[eventSeverity(e, signals)]);
  return events.reduce((best, e, i) => (rank(e) >= rank(events[best]) ? i : best), 0);
}
