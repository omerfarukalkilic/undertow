import { describe, expect, it } from 'vitest';
import { eventSeverity, featuredEvent } from './event-rank';
import type { TimelineEvent } from './events';
import type { Signal } from './types';

const ev = (at: string, severity?: TimelineEvent['severity'], origin: TimelineEvent['origin'] = 'code'): TimelineEvent =>
  ({ at, kind: 'large_sell', magnitude: 1, summary: '', evidence: [], origin, ...(severity ? { severity } : {}) });
// the kind's signal carries the worst of its events
const signals = [{ id: 'event_large_sell', status: 'ok', severity: 'high' }] as Signal[];

describe('eventSeverity', () => {
  it("uses the event's own rating, not the worst of its kind", () => {
    expect(eventSeverity(ev('2026-06-01T00:00:00Z', 'medium'), signals)).toBe('medium');
  });
  it('falls back to the kind signal for events cached without a rating', () => {
    expect(eventSeverity(ev('2026-06-01T00:00:00Z'), signals)).toBe('high');
  });
});

describe('featuredEvent', () => {
  it('opens the high sell, not a later medium one', () => {
    const events = [ev('2026-05-30T00:00:00Z', 'high'), ev('2026-05-31T00:00:00Z', 'medium')];
    expect(featuredEvent(events, signals)).toBe(0);
  });
  it('on a tie the latest wins; agent events rank last', () => {
    expect(featuredEvent([ev('2026-05-30T00:00:00Z', 'medium'), ev('2026-05-31T00:00:00Z', 'medium')], signals)).toBe(1);
    expect(featuredEvent([ev('2026-05-30T00:00:00Z', 'low'), ev('2026-05-31T00:00:00Z', undefined, 'agent')], signals)).toBe(0);
  });
});
