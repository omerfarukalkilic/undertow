import type { ReactNode } from 'react';

/** Native <details> disclosure: keyboard and screen-reader state come from the browser. */
export function Expander({ title, meta, children, id }: { title: string; meta?: string; children: ReactNode; id?: string }) {
  return (
    <details id={id} className="group border-t border-rule">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 py-3 [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden="true"
          className="inline-block size-2 shrink-0 -rotate-45 border-r-2 border-b-2 border-muted transition-transform duration-150 group-open:rotate-45"
        />
        <h2 className="text-base font-semibold">{title}</h2>
        {meta && <span className="text-sm text-muted">{meta}</span>}
      </summary>
      <div className="pb-6">{children}</div>
    </details>
  );
}
