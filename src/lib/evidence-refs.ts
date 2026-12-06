// Inline evidence references in agent prose, such as "(E20)" or "(E9, E4)". Pure and isomorphic: the verifier
// uses it to check that cited ids exist, the report UI to turn them into evidence links (plain-text segments, no HTML).

const ID = 'E[1-9]\\d*';
const ID_LIST = `${ID}(?:\\s*[,;]\\s*${ID})*`;

/** Every inline id, in order (whole words only: "E2E" or "E12a" are not ids). */
export function inlineEvidenceIds(text: string): string[] {
  return [...text.matchAll(new RegExp(`\\b${ID}\\b`, 'g'))].map((m) => m[0]);
}

const GROUP = `\\(\\s*(${ID_LIST})\\s*\\)`;

// Trailing spaces/tabs, by a backwards scan. A regex prefix like /[ \t]*\(/ is quadratic on long blank runs.
function trimBlanksEnd(s: string): string {
  let i = s.length;
  while (i > 0 && (s[i - 1] === ' ' || s[i - 1] === '\t')) i--;
  return s.slice(0, i);
}

/** Remove parentheticals that hold only ids, with the space before them: "in 2024 (E1)." becomes "in 2024.". */
export function stripIdGroups(text: string): string {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(new RegExp(GROUP, 'g'))) {
    const idx = m.index ?? 0;
    out = trimBlanksEnd(out + text.slice(last, idx));
    last = idx + m[0].length;
  }
  return out + text.slice(last);
}

export type ProseSegment = { kind: 'text'; text: string } | { kind: 'ref'; id: string };

/**
 * Split prose into text and evidence-reference segments. An id-only group "(E9, E4)" loses its parentheses; ids not in
 * `known` are dropped from the displayed text together with the space before them.
 */
export function segmentProse(text: string, known: ReadonlySet<string>): ProseSegment[] {
  const out: ProseSegment[] = [];
  const pushText = (t: string) => {
    if (!t) return;
    const prev = out.at(-1);
    if (prev?.kind === 'text') prev.text += t;
    else out.push({ kind: 'text', text: t });
  };
  const re = new RegExp(`${GROUP}|\\b(${ID})\\b`, 'g');
  let last = 0;
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0;
    pushText(text.slice(last, idx));
    last = idx + m[0].length;
    const ids = (m[1] ?? m[2]).split(/\s*[,;]\s*/).filter((id) => known.has(id));
    if (!ids.length) {
      // drop the reference and the blanks before it
      const prev = out.at(-1);
      if (prev?.kind === 'text') {
        prev.text = trimBlanksEnd(prev.text);
        if (!prev.text) out.pop();
      }
      continue;
    }
    ids.forEach((id, i) => {
      if (i > 0) pushText(' ');
      out.push({ kind: 'ref', id });
    });
  }
  pushText(text.slice(last));
  return out;
}
