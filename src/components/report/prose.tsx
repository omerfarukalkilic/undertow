import { Fragment } from 'react';
import { EvidenceTag } from '@/components/evidence-tag';
import { inlineEvidenceIds, segmentProse } from '@/lib/evidence-refs';

/**
 * Agent prose with inline references such as "(E20)" or "(E9, E4)" rendered as evidence links, like the [E#] tags.
 * Ids that are not in this report's evidence are left out of the displayed text. Plain-text segments only: React
 * escapes them, no HTML is ever parsed.
 */
export function ProseWithEvidence({ text, evidenceIds }: { text: string; evidenceIds: ReadonlySet<string> }) {
  return (
    <>
      {segmentProse(text, evidenceIds).map((s, i) => (s.kind === 'ref' ? <EvidenceTag key={i} id={s.id} /> : <Fragment key={i}>{s.text}</Fragment>))}
    </>
  );
}

/** Ids for the trailing tag list, minus those already linked inline in `text`. */
export function notInline(ids: readonly string[], text: string): string[] {
  const inline = new Set(inlineEvidenceIds(text));
  return ids.filter((id) => !inline.has(id));
}
