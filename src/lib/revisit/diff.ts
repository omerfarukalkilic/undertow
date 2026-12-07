// "Since you last looked": a compact snapshot of what one result said, and what changed between two of them.
// Pure and isomorphic (the report card imports the types). Code-computed only: no LLM, no new rule.
import type { EvidenceId } from '@/lib/evidence';
import { checkCoverage } from '@/lib/report-state';
import type { EventKind, TimelineEvent } from '@/lib/signals/events';
import type { RiskLevel, Severity, Signal, SignalId } from '@/lib/signals/types';

export type ShownLevel = RiskLevel | 'Not rated';

export interface BaselineSignal {
  severity: Severity;
  summary: string;
  evidence: EvidenceId[];
}

export interface BaselineEvent {
  at: string;
  kind: EventKind;
  severity: Severity;
  summary: string;
  evidence: EvidenceId[];
}

/** What one result said, small enough to keep per wallet and mint. `at` is the result's generatedAt. */
export interface Baseline {
  at: string;
  level: ShownLevel;
  signals: Partial<Record<SignalId, BaselineSignal>>; // ok signals only
  events: BaselineEvent[]; // code events only (agent events have no rating)
}

export type Change =
  | { kind: 'level'; from: ShownLevel; to: ShownLevel; worse: boolean }
  | { kind: 'signal'; id: SignalId; from: Severity; to: Severity; worse: boolean; summary: string; evidence: EvidenceId[] }
  | { kind: 'event'; event: BaselineEvent };

export interface Revisit {
  since: string; // the earlier result's generatedAt
  changes: Change[];
}

const RANK: Record<Severity, number> = { none: 0, low: 1, medium: 2, high: 3, critical: 4 };
const LEVEL_RANK: Record<ShownLevel, number> = { 'Not rated': -1, Low: 0, Medium: 1, High: 2, Critical: 3 };
// collection lag: an event stamped a little before the earlier result can still be new to it
const EVENT_SLACK_MS = 3_600_000;
const eventKey = (e: Pick<BaselineEvent, 'at' | 'kind'>) => `${e.kind}@${e.at}`;

export function toBaseline(r: { generatedAt: string; level: RiskLevel; signals: Signal[]; timeline: TimelineEvent[] }): Baseline {
  const signals: Baseline['signals'] = {};
  for (const s of r.signals) if (s.status === 'ok') signals[s.id] = { severity: s.severity, summary: s.summary, evidence: s.evidence };
  const events = r.timeline
    .filter((e) => e.origin === 'code')
    .map((e) => ({ at: e.at, kind: e.kind, severity: e.severity ?? signals[`event_${e.kind}`]?.severity ?? 'none', summary: e.summary, evidence: e.evidence }));
  return { at: r.generatedAt, level: checkCoverage(r.signals).rated ? r.level : 'Not rated', signals, events };
}

/**
 * What changed from `prev` to `cur`: the shown level, ok signals whose severity moved (both results checked them),
 * and code events `prev` did not have that happened after it (less an hour of slack). Order: level, signals that got
 * worse (worst first), new events (worst first, then newest), signals that got better.
 */
export function diffBaselines(prev: Baseline, cur: Baseline): Change[] {
  const out: Change[] = [];
  if (prev.level !== cur.level) out.push({ kind: 'level', from: prev.level, to: cur.level, worse: LEVEL_RANK[cur.level] > LEVEL_RANK[prev.level] });

  const signals: Extract<Change, { kind: 'signal' }>[] = [];
  for (const [id, now] of Object.entries(cur.signals) as [SignalId, BaselineSignal][]) {
    const was = prev.signals[id];
    if (!was || was.severity === now.severity) continue;
    signals.push({ kind: 'signal', id, from: was.severity, to: now.severity, worse: RANK[now.severity] > RANK[was.severity], summary: now.summary, evidence: now.evidence });
  }
  const bySeverity = (a: Severity, b: Severity) => RANK[b] - RANK[a];
  signals.sort((a, b) => bySeverity(a.to, b.to));

  const seen = new Set(prev.events.map(eventKey));
  const after = Date.parse(prev.at) - EVENT_SLACK_MS;
  const events = cur.events
    .filter((e) => !seen.has(eventKey(e)) && Date.parse(e.at) > after)
    .sort((a, b) => bySeverity(a.severity, b.severity) || Date.parse(b.at) - Date.parse(a.at))
    .map((event) => ({ kind: 'event' as const, event }));

  return [...out, ...signals.filter((s) => s.worse), ...events, ...signals.filter((s) => !s.worse)];
}
