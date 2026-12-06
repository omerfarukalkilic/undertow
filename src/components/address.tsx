'use client';

import { useState } from 'react';
import { shortAddress } from '@/lib/format';

/** Shortened mint/wallet address in mono; the full value is in the title and goes to the clipboard on copy. */
export function Address({ value, label = 'address', copy = true }: { value: string; label?: string; copy?: boolean }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
    window.setTimeout(() => setState('idle'), 2000);
  };
  return (
    <span className="inline-flex items-center gap-1">
      <span className="font-mono text-sm text-muted" title={value}>
        {shortAddress(value)}
      </span>
      {copy && (
        <button
          type="button"
          onClick={onCopy}
          className="inline-flex min-h-8 min-w-8 items-center justify-center rounded px-1.5 text-xs text-muted transition-colors hover:text-foreground pointer-coarse:min-h-11"
          aria-label={`Copy full ${label} ${value}`}
        >
          {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}
        </button>
      )}
      <span className="sr-only" aria-live="polite">
        {state === 'copied' ? `Full ${label} copied` : state === 'failed' ? 'Could not copy. Your browser blocked clipboard access.' : ''}
      </span>
    </span>
  );
}
