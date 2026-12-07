import type { ReactNode } from 'react';

type Tone = 'info' | 'warning' | 'error';

const toneClass = {
  info: 'border-rule',
  warning: 'border-medium-bar',
  error: 'border-critical-bar',
} as const satisfies Record<Tone, string>;
const prefix = { info: '', warning: 'Note: ', error: 'Error: ' } as const satisfies Record<Tone, string>;

/** State message: what happened and what to do next. Errors are announced (role=alert), others politely. */
export function Notice({ tone = 'info', title, children, actions }: { tone?: Tone; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-md border bg-surface px-4 py-3 ${toneClass[tone]}`}>
      <p className="font-semibold">
        {prefix[tone] && <span className="sr-only">{prefix[tone]}</span>}
        {title}
      </p>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
      {actions && <div className="mt-3 flex flex-wrap items-center gap-3">{actions}</div>}
    </div>
  );
}
