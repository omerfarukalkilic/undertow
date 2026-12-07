'use client';

import { useId, useState, type ReactNode } from 'react';
import { GLOSSARY, type GlossaryKey } from '@/lib/glossary';

/**
 * Term with a plain-language definition. Disclosure pattern: a real button (keyboard: Tab, Enter/Space, Esc),
 * the definition is also linked with aria-describedby so screen readers hear it on focus. The definition opens
 * inline below the term instead of floating, so it is never clipped on small screens and works on touch.
 */
export function GlossaryTerm({ term, children }: { term: GlossaryKey; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-describedby={`${id}-desc`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setOpen(false);
          }
        }}
        className="cursor-help rounded-sm text-left underline decoration-muted decoration-dotted underline-offset-4 hover:decoration-accent"
      >
        {children ?? term}
      </button>
      <span id={`${id}-desc`} hidden>
        {GLOSSARY[term]}
      </span>
      {/* always rendered so aria-controls resolves; `hidden` while closed */}
      <span id={id} role="note" hidden={!open} className="mt-1 block max-w-prose rounded-md border border-rule bg-surface px-3 py-2 text-sm font-normal text-foreground">
        <span className="font-semibold">{term[0].toUpperCase() + term.slice(1)}: </span>
        {GLOSSARY[term]}
      </span>
    </>
  );
}
