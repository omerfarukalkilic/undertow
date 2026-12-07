import { describe, expect, it } from 'vitest';
import { inlineEvidenceIds, segmentProse, stripIdGroups } from './evidence-refs';

const known = new Set(['E4', 'E9', 'E20']);
const render = (text: string) =>
  segmentProse(text, known)
    .map((s) => (s.kind === 'ref' ? `[${s.id}]` : s.text))
    .join('');

describe('inlineEvidenceIds', () => {
  it('finds E-ids as whole words only', () => {
    expect(inlineEvidenceIds('See (E20) and E9, E4; not E0, E2E, xE5 or E12a.')).toEqual(['E20', 'E9', 'E4']);
  });
});

describe('stripIdGroups', () => {
  it('removes id-only parentheticals with their leading space, keeps other parentheses', () => {
    expect(stripIdGroups('In 2024 (E1). Saw 3 (E1, E2) wallets (mostly new).')).toBe('In 2024. Saw 3 wallets (mostly new).');
  });
});

describe('segmentProse', () => {
  it('turns an id-only group into tags without the parentheses', () => {
    expect(render('Liquidity is $1.77M (E20).')).toBe('Liquidity is $1.77M [E20].');
    expect(render('Top holder owns 47.5% (E9, E4).')).toBe('Top holder owns 47.5% [E9] [E4].');
  });

  it('links bare ids too', () => {
    expect(render('See E9 for the pool.')).toBe('See [E9] for the pool.');
  });

  it('removes ids that are not in the evidence list from the displayed text', () => {
    expect(render('Liquidity is thin (E77).')).toBe('Liquidity is thin.');
    expect(render('Owns 47.5% (E9, E77).')).toBe('Owns 47.5% [E9].');
    expect(render('As E77 shows, it fell.')).toBe('As shows, it fell.');
  });

  it('keeps text-only parentheses and markup-looking text as plain text segments', () => {
    const segs = segmentProse('<img src=x onerror=alert(1)> (mostly new) (E4)', known);
    expect(segs).toEqual([
      { kind: 'text', text: '<img src=x onerror=alert(1)> (mostly new) ' },
      { kind: 'ref', id: 'E4' },
    ]);
  });

  it('text without ids is one segment; empty text is none', () => {
    expect(segmentProse('Plain.', known)).toEqual([{ kind: 'text', text: 'Plain.' }]);
    expect(segmentProse('', known)).toEqual([]);
  });
});

describe('linear time on long whitespace runs', () => {
  it('100K spaces before "(E1)" completes in under 50 ms', () => {
    const text = `${' '.repeat(100_000)}(E1)`;
    const t0 = performance.now();
    expect(segmentProse(text, new Set(['E1'])).at(-1)).toEqual({ kind: 'ref', id: 'E1' });
    expect(segmentProse(text, new Set())).toEqual([]);
    expect(stripIdGroups(text)).toBe('');
    expect(performance.now() - t0).toBeLessThan(50);
  });

  it('100K spaces with no id group completes in under 50 ms', () => {
    const text = `x${' '.repeat(100_000)}(y)`;
    const t0 = performance.now();
    expect(stripIdGroups(text)).toBe(text);
    expect(segmentProse(text, new Set(['E1']))).toEqual([{ kind: 'text', text }]);
    expect(performance.now() - t0).toBeLessThan(50);
  });
});
