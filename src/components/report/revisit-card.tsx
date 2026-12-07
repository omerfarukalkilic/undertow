'use client';

import type { ReactNode } from 'react';
import { EvidenceTags } from '@/components/evidence-tag';
import { ProseWithEvidence } from '@/components/report/prose';
import { formatDuration, utcLong, utcShort } from '@/lib/format';
import { SEVERITY_LABEL, signalLabel } from '@/lib/labels';
import type { Change, Revisit } from '@/lib/revisit/diff';
import { EVENT_TITLE, SELECT_EVENT, type SelectEventDetail } from './timeline';

const SHOWN = 6;
const DAY = 86_400_000;

function ago(ms: number): string {
  const days = Math.floor(ms / DAY);
  if (days >= 1) return `${days} day${days === 1 ? '' : 's'} ago`;
  return `${formatDuration(ms)} ago`;
}

function showEvent(detail: SelectEventDetail) {
  window.dispatchEvent(new CustomEvent(SELECT_EVENT, { detail }));
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.getElementById('happened-h')?.parentElement?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
}

/** One change. Without `evidenceIds` (the watchlist page, where this report's evidence is not loaded) it is plain text. */
export function ChangeLine({ c, evidenceIds, children }: { c: Change; evidenceIds?: ReadonlySet<string>; children?: ReactNode }) {
  const prose = (text: string) => (evidenceIds ? <ProseWithEvidence text={text} evidenceIds={evidenceIds} /> : text.replace(/\s*\(E\d+(?:,\s*E\d+)*\)/g, ''));
  const tags = (ids: readonly string[]) => (evidenceIds ? <EvidenceTags ids={ids} max={3} /> : null);
  // to or from Not rated is a change in what could be checked, not in risk: neither better nor worse
  const unrated = c.kind === 'level' && (c.from === 'Not rated' || c.to === 'Not rated');
  const tone = unrated ? 'neutral' : c.kind === 'event' || c.worse ? 'worse' : 'better';
  const mark = <span aria-hidden="true" className={`revisit-mark ${tone}`} />;
  if (c.kind === 'level')
    return (
      <li>
        {mark}
        <span>
          Risk level <b>{c.from}</b> → <b>{c.to}</b>
          <span className="sr-only">{unrated ? (c.to === 'Not rated' ? ' (data missing, not a lower risk)' : ' (rated again)') : c.worse ? ' (higher)' : ' (lower)'}</span>
        </span>
        {children}
      </li>
    );
  if (c.kind === 'signal')
    return (
      <li>
        {mark}
        <span>
          <b>{signalLabel(c.id).label}</b> {SEVERITY_LABEL[c.from]} → {SEVERITY_LABEL[c.to]}: {prose(c.summary)} {tags(c.evidence)}
        </span>
        {children}
      </li>
    );
  const e = c.event;
  return (
    <li>
      {mark}
      <span>
        New <b>{EVENT_TITLE[e.kind].toLowerCase()}</b> ({SEVERITY_LABEL[e.severity].toLowerCase()}),{' '}
        {evidenceIds ? (
          <button type="button" className="revisit-link" onClick={() => showEvent({ at: e.at, kind: e.kind })}>
            <time dateTime={e.at}>{utcShort(e.at)}</time>
          </button>
        ) : (
          <time dateTime={e.at} className="font-mono">
            {utcShort(e.at)}
          </time>
        )}
        : {prose(e.summary)} {tags(e.evidence)}
      </span>
      {children}
    </li>
  );
}

/** "Since you last looked": what changed between this wallet's earlier result for the token and this one. */
// relative to this result's generatedAt (pure render; a cached result is at most 15 minutes old)
export function RevisitCard({ revisit, generatedAt, evidenceIds }: { revisit: Revisit; generatedAt: string; evidenceIds: ReadonlySet<string> }) {
  const when = (
    <time dateTime={revisit.since} title={utcLong(revisit.since)}>
      {ago(Date.parse(generatedAt) - Date.parse(revisit.since))}
    </time>
  );
  if (!revisit.changes.length)
    return (
      <p className="studio-revisit quiet text-sm text-muted">
        No meaningful change since you last looked ({when}): same level, same signal ratings, no new events.
      </p>
    );
  const shown = revisit.changes.slice(0, SHOWN);
  const more = revisit.changes.length - shown.length;
  return (
    <section className="studio-revisit" aria-labelledby="revisit-h">
      <h2 id="revisit-h">
        Since you last looked <small>{when}</small>
      </h2>
      <ul>
        {shown.map((c, i) => (
          <ChangeLine key={i} c={c} evidenceIds={evidenceIds} />
        ))}
      </ul>
      {more > 0 && <p className="text-sm text-muted">+{more} smaller changes in Signals and the timeline below.</p>}
    </section>
  );
}
