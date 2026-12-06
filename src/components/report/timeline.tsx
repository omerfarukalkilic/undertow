import { EvidenceTags } from '@/components/evidence-tag';
import { SEVERITY_BAR } from '@/components/level-badge';
import { notInline, ProseWithEvidence } from '@/components/report/prose';
import { utcShort } from '@/lib/format';
import { EVENT_LABEL, SEVERITY_LABEL } from '@/lib/labels';
import type { TimelineEvent } from '@/lib/signals/events';
import type { Signal } from '@/lib/signals/types';

/**
 * "What happened": vertical event log. Left gutter = UTC time (mono), then a severity bar, then the summary.
 * Rule-detected events take the severity of their event signal; agent events are marked and left unrated
 * (the agent cannot set severity or the risk level).
 */
export function Timeline({ events, signals, evidenceIds }: { events: TimelineEvent[]; signals: Signal[]; evidenceIds: ReadonlySet<string> }) {
  const unavailable = signals.filter((s) => s.id.startsWith('event_') && s.status !== 'ok').length;
  if (!events.length) {
    return (
      <p className="text-muted">
        No events were detected in the last 7 days of data we checked.
        {unavailable > 0 && ` ${unavailable} event check${unavailable === 1 ? ' was' : 's were'} not possible; see Signals below.`}
      </p>
    );
  }
  const sevOf = (e: TimelineEvent) => {
    if (e.origin === 'agent') return 'unrated' as const;
    return signals.find((s) => s.id === `event_${e.kind}`)?.severity ?? 'none';
  };
  return (
    <div>
      <p className="mb-2 font-mono text-xs text-muted" aria-hidden="true">
        Time, UTC
      </p>
      <ol className="space-y-1">
        {events.map((e, i) => {
          const sev = sevOf(e);
          return (
            <li key={`${e.at}-${e.kind}-${i}`} className="grid grid-cols-[6.5rem_0.25rem_1fr] gap-x-3 py-1.5 sm:grid-cols-[7.5rem_0.25rem_1fr]">
              <time dateTime={e.at} className="pt-0.5 font-mono text-sm text-muted tabular-nums">
                <span className="sr-only">UTC </span>
                {utcShort(e.at)}
              </time>
              <span aria-hidden="true" className={`rounded-sm ${SEVERITY_BAR[sev]}`} />
              <div className="min-w-0">
                <p className="break-words">
                  {e.origin === 'agent' ? (
                    <>
                      <ProseWithEvidence text={e.summary} evidenceIds={evidenceIds} /> <EvidenceTags ids={notInline(e.evidence, e.summary)} />
                    </>
                  ) : (
                    <>
                      {e.summary} <EvidenceTags ids={e.evidence} />
                    </>
                  )}
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  {EVENT_LABEL[e.kind]} ·{' '}
                  {e.origin === 'agent' ? (
                    <span className="rounded-sm border border-border px-1 text-foreground">Found by agent, not rated</span>
                  ) : (
                    <>Detected by rule, severity {SEVERITY_LABEL[sev as keyof typeof SEVERITY_LABEL].toLowerCase()}</>
                  )}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
