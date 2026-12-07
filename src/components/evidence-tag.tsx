'use client';

import { useState, type MouseEvent } from 'react';

export const evidenceAnchor = (id: string) => `ev-${id}`;

/**
 * [E4] tag: a real link to the evidence entry (works without JS through :target). With JS it also opens the
 * enclosing <details>, moves focus to the entry so keyboard users land there, and flashes it briefly.
 */
export function EvidenceTag({ id }: { id: string }) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    const el = document.getElementById(evidenceAnchor(id));
    if (!el) return;
    e.preventDefault();
    el.closest('details')?.setAttribute('open', '');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    el.focus({ preventScroll: true });
    history.replaceState(null, '', `#${evidenceAnchor(id)}`);
    el.dataset.flash = 'true';
    window.setTimeout(() => {
      delete el.dataset.flash;
    }, 1600);
  };
  return (
    <a
      href={`#${evidenceAnchor(id)}`}
      onClick={onClick}
      aria-label={`Evidence ${id}`}
      className="inline-flex min-h-6 items-center rounded-sm px-0.5 font-mono text-xs text-accent underline-offset-2 hover:underline pointer-coarse:min-h-8"
    >
      [{id}]
    </a>
  );
}

/** Tags for a list of evidence ids; long lists (a signal built from 20 pools) show `max` and a toggle for the rest. */
export function EvidenceTags({ ids, max = 6 }: { ids: readonly string[]; max?: number }) {
  const [all, setAll] = useState(false);
  const uniq = [...new Set(ids)];
  if (!uniq.length) return null;
  const shown = all || uniq.length <= max ? uniq : uniq.slice(0, max - 1);
  const hidden = uniq.length - shown.length;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1 align-baseline">
      {shown.map((id) => (
        <EvidenceTag key={id} id={id} />
      ))}
      {hidden > 0 && (
        <button type="button" onClick={() => setAll(true)} className="min-h-6 rounded-sm px-1 text-xs text-muted hover:text-foreground pointer-coarse:min-h-8">
          +{hidden} more
        </button>
      )}
    </span>
  );
}
