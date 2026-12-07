import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Change } from '@/lib/revisit/diff';
import { ChangeLine } from './revisit-card';

const html = (c: Change) => renderToStaticMarkup(createElement(ChangeLine, { c }));

describe('ChangeLine level marks', () => {
  it('Not rated is neither better nor worse', () => {
    const toUnrated = html({ kind: 'level', from: 'High', to: 'Not rated', worse: false });
    expect(toUnrated).toContain('revisit-mark neutral');
    expect(toUnrated).toContain('data missing, not a lower risk');
    expect(toUnrated).not.toContain('(lower)');
    expect(html({ kind: 'level', from: 'Not rated', to: 'Low', worse: true })).toContain('revisit-mark neutral');
  });
  it('rated changes keep their direction', () => {
    expect(html({ kind: 'level', from: 'Low', to: 'High', worse: true })).toContain('revisit-mark worse');
    expect(html({ kind: 'level', from: 'High', to: 'Low', worse: false })).toContain('revisit-mark better');
  });
});
