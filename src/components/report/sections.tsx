import type { TraceEntry } from '@/lib/agent/run';
import type { Availability, AvailabilityKey } from '@/lib/collect';
import type { Evidence } from '@/lib/evidence';
import type { VerifiedReport } from '@/lib/verify';
import type { Signal } from '@/lib/signals/types';
import { evidenceAnchor, EvidenceTags } from '@/components/evidence-tag';
import { Expander } from '@/components/expander';
import { GlossaryTerm } from '@/components/glossary-term';
import { SEVERITY_BAR } from '@/components/level-badge';
import { evidenceJson, utcLong } from '@/lib/format';
import { AVAILABILITY_LABEL, REJECT_LABEL, signalLabel, signalStatusText, SOURCE_LABEL } from '@/lib/labels';

// Lower layer of the report: every section is a native <details>. All external text renders as plain text.

const statusTone = (s: Signal) => (s.status === 'ok' ? SEVERITY_BAR[s.severity] : 'bg-transparent border border-border');

function SignalRow({ s }: { s: Signal }) {
  const { label, term } = signalLabel(s.id);
  return (
    <li className="grid gap-x-4 gap-y-1 border-b border-rule py-3 last:border-b-0 sm:grid-cols-[12rem_1fr]">
      <div className="font-medium">{term ? <GlossaryTerm term={term}>{label}</GlossaryTerm> : label}</div>
      <div className="min-w-0 space-y-1">
        <p className="flex items-center gap-2 text-sm">
          <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-sm ${statusTone(s)}`} />
          <span className={s.status === 'ok' ? 'font-medium' : 'text-muted'}>{signalStatusText(s)}</span>
        </p>
        <p className="text-sm break-words text-muted">
          {s.summary} <EvidenceTags ids={s.evidence} max={4} />
        </p>
      </div>
    </li>
  );
}

export function SignalsSection({ signals, availability }: { signals: Signal[]; availability: Record<AvailabilityKey, Availability> }) {
  const n = (st: Signal['status']) => signals.filter((s) => s.status === st).length;
  const snapshot = signals.filter((s) => !s.id.startsWith('event_'));
  const events = signals.filter((s) => s.id.startsWith('event_'));
  const sources = Object.entries(availability) as Array<[AvailabilityKey, Availability]>;
  return (
    <Expander id="rs-signals" title="Signals" meta={`${n('ok')} checked · ${n('unavailable')} unavailable · ${n('not_checked')} not checked`}>
      <h3 className="mt-1 text-sm font-semibold text-muted">Current state</h3>
      <ul>
        {snapshot.map((s) => (
          <SignalRow key={s.id} s={s} />
        ))}
      </ul>
      <h3 className="mt-6 text-sm font-semibold text-muted">Event checks, last 7 days</h3>
      <ul>
        {events.map((s) => (
          <SignalRow key={s.id} s={s} />
        ))}
      </ul>
      <h3 className="mt-6 text-sm font-semibold text-muted">Data sources</h3>
      <p className="mt-1 text-sm text-muted">Signals whose source is unavailable are left out of the risk level instead of being guessed.</p>
      <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-sm">
        {sources.map(([k, v]) => (
          <div key={k} className="contents">
            <dt>{SOURCE_LABEL[k] ?? k}</dt>
            <dd className={v === 'ok' ? 'text-muted' : 'font-medium'}>{AVAILABILITY_LABEL[v] ?? v}</dd>
          </div>
        ))}
      </dl>
    </Expander>
  );
}

export function EvidenceValue({ value }: { value: unknown }) {
  const j = evidenceJson(value);
  return (
    <details className="mt-2">
      <summary className="inline-flex min-h-8 cursor-pointer items-center text-sm text-accent">Show raw value</summary>
      <pre className="mt-2 max-h-96 overflow-auto rounded-md bg-surface p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all">{j.text}</pre>
      {j.truncated && (
        <p className="mt-1 text-xs text-muted">
          Showing the first {j.text.length.toLocaleString('en-US')} of {j.length.toLocaleString('en-US')} characters.
        </p>
      )}
    </details>
  );
}

export function EvidenceSection({ evidence }: { evidence: Evidence[] }) {
  return (
    <Expander title="Evidence" meta={`${evidence.length} records`} id="evidence">
      <p className="text-sm text-muted">Every figure in this report links to one of these records: raw API or RPC data, or a value our code derived from them.</p>
      <ol className="mt-3">
        {evidence.map((e) => (
          <li key={e.id} id={evidenceAnchor(e.id)} tabIndex={-1} className="evidence-entry -mx-2 rounded-md border-b border-rule px-2 py-3 last:border-b-0">
            <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-mono text-sm font-semibold">{e.id}</span>
              <span className="min-w-0 break-words">{e.label}</span>
            </p>
            <p className="mt-0.5 flex flex-wrap gap-x-3 font-mono text-xs text-muted">
              <span>{e.source}</span>
              <time dateTime={e.fetchedAt}>{utcLong(e.fetchedAt)}</time>
            </p>
            <EvidenceValue value={e.value} />
          </li>
        ))}
      </ol>
    </Expander>
  );
}

export function TraceSection({ trace, ran }: { trace: TraceEntry[]; ran: boolean }) {
  return (
    <Expander id="rs-trace" title="Agent trace" meta={`${trace.length} tool call${trace.length === 1 ? '' : 's'}`}>
      {!trace.length ? (
        <p className="text-sm text-muted">{ran ? 'The agent made no tool calls.' : 'The agent did not run for this result.'}</p>
      ) : (
        <>
          <p className="text-sm text-muted">The tools the agent chose to call, in order, and the evidence each call added.</p>
          <ol className="mt-3 space-y-3">
            {trace.map((t, i) => {
              const input = evidenceJson(t.input, 400);
              return (
                <li key={i} className="grid grid-cols-[2rem_1fr] gap-x-2">
                  <span className="font-mono text-sm text-muted tabular-nums">{i + 1}.</span>
                  <div className="min-w-0">
                    <p className="font-mono text-sm break-all">{t.tool}</p>
                    <pre className="mt-1 overflow-auto rounded-md bg-surface px-3 py-2 font-mono text-xs whitespace-pre-wrap break-all">
                      {input.text}
                      {input.truncated ? '\n(truncated)' : ''}
                    </pre>
                    {t.evidenceAdded.length > 0 && (
                      <p className="mt-1 text-xs text-muted">
                        Added <EvidenceTags ids={t.evidenceAdded} />
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </Expander>
  );
}

export function RejectedSection({ rejected }: { rejected: VerifiedReport['rejected'] }) {
  return (
    <Expander id="rs-rejected" title="Rejected claims" meta={`${rejected.length}`}>
      <p className="text-sm text-muted">
        The agent wrote these, but our code could not match their numbers to the evidence, so they were removed from the report.
      </p>
      {rejected.length === 0 ? (
        <p className="mt-3 text-sm">No claims were rejected.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {rejected.map((r, i) => (
            <li key={i}>
              <p className="break-words">
                <span className="sr-only">Rejected claim: </span>“{r.claim}”
              </p>
              <p className="text-sm">Reason: {REJECT_LABEL[r.reason] ?? r.reason}</p>
            </li>
          ))}
        </ul>
      )}
    </Expander>
  );
}
