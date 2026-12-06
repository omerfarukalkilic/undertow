import type { EvidenceId, EvidenceStore } from '@/lib/evidence';
import type { Claim, Figure, RejectReason, ReportDraft, VerifiedReport } from '@/lib/agent/report-schema';
import type { TimelineEvent } from '@/lib/signals/events';

export type { Figure, Claim, ReportDraft, VerifiedReport } from '@/lib/agent/report-schema';

/*
 * Evidence verifier (brief, Task 7). Pure, no I/O. A claim survives only if
 *  1. every figure resolves in the store (unknown_evidence),
 *  2. every figure matches the resolved value within relative tol (value_mismatch),
 *  3. every non-exempt number in its text matches a figure (unbacked_number).
 * Priority when several fail: unknown_evidence > value_mismatch > unbacked_number.
 *
 * Text vs figure: N matches F if |N-F| <= max(tol*|F|, min(halfUnit, 0.1*|F|)); halfUnit = half of the last
 * displayed digit's place times the suffix multiplier ("$1.2M" -> 50,000; "38%" -> 0.5), so display rounding passes
 * but a coarse "$1M" cannot absorb 510K. Pairing: a % token (%, percent, pct) in text must match a pct figure and a pct
 * figure must be matched by a % token.
 * Figure vs evidence: relative tol only; both 0 matches. No ratio conversion: evidence percentages are already in
 * percent units (3.5 means 3.5%), so figure 50 never matches evidence 0.5.
 * Magnitude suffixes (optional spaces before, case-insensitive): k/m/b, thousand/million/billion/trillion/hundred (+plural),
 * bn/mn/mln/mm/mil/mio, bps, x/×, %/percent/pct; any suffix, sign, $, decimals, comma, or being part of a ratio (60:40) or
 * fraction (1/2) removes the small-integer exemption. Times are stripped only with UTC/GMT/am/pm or after "at ".
 * Exempt text numbers: plain integers 1..10 (not glued to letters), years 2009-2100 only with a context word before
 * (in/since/by/from/until/during/early/late/mid/Q1-4/month name) AND end/punctuation/month/quarter after, a day 1-31
 * right after a month name, window tokens 1h 6h 24h 7d 14d 30d. ISO dates, HH:MM times and
 * evidence ids (E12) are stripped before parsing.
 * Summary has no figures of its own: its numbers may match figures of claims/events that were themselves verified.
 *
 * Known limits: spelled-out numbers ("half", "twelve") are NOT caught; the Task 9 prompt must require digits.
 */

export const SUMMARY_WITHHELD = 'Summary withheld: it contained a figure we could not verify.';

interface ParsedNumber {
  value: number;
  halfUnit: number;
  exempt: boolean;
  pct: boolean;
}
interface PoolEntry {
  value: number;
  pct: boolean;
}

const STRIP_RE =
  /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?\b|\b\d{1,2}:\d{2}(?::\d{2})?\b(?=[ \t]*(?:UTC|GMT|am|pm)\b)|(?<=\bat )\d{1,2}:\d{2}(?::\d{2})?\b|\bE\d+\b|\b(?:1[hH]|6[hH]|24[hH]|7[dD]|14[dD]|30[dD])\b/g;
const NUM_RE =
  /(?<![\d.])(?:(?<!\w)([-−]))?(\$)?(?:(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?|\.(\d+))(?:[ \t]*(thousands?|millions?|billions?|trillions?|hundreds?|mln|mn|mm|bn|mil|mio)(?![a-z])|[ \t]*([kmb])(?![a-z])|[ \t]*(%|percent(?![a-z])|pct(?![a-z]))|[ \t]*(bps(?![a-z]))|[ \t]*([x×])(?![a-z]))?/gi;
const MULT: Record<string, number> = {
  k: 1e3, thousand: 1e3, thousands: 1e3,
  m: 1e6, mm: 1e6, mn: 1e6, mln: 1e6, mil: 1e6, mio: 1e6, million: 1e6, millions: 1e6,
  b: 1e9, bn: 1e9, billion: 1e9, billions: 1e9,
  trillion: 1e12, trillions: 1e12,
  hundred: 100, hundreds: 100,
};
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAY_CTX_RE = new RegExp(`\\b${MONTH}[ \\t]+$`, 'i');
const YEAR_AFTER_RE = new RegExp(`^[ \\t]*(?:$|[,.;:)!?\\-–—]|(?:${MONTH}|Q[1-4])(?![a-z]))`, 'i');
const YEAR_CTX_RE =
  /(?:\b(?:in|since|by|from|until|during|early|late|mid|Q[1-4])|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{1,2},?)?)[\s-]+$/i;

function parseNumbers(text: string): ParsedNumber[] {
  const src = text.replace(STRIP_RE, ' ');
  const out: ParsedNumber[] = [];
  for (const m of src.matchAll(NUM_RE)) {
    const [whole, sign, dollar, int, frac, lead, word, letter, pctTok, bps, times] = m;
    const suffix = (word ?? letter)?.toLowerCase();
    const mult = suffix ? MULT[suffix] : 1;
    const fracDigits = frac ?? lead;
    const abs = Number(`${int ? int.replace(/,/g, '') : '0'}${fracDigits ? `.${fracDigits}` : ''}`) * mult;
    const value = sign ? -abs : abs;
    const halfUnit = 0.5 * 10 ** -(fracDigits?.length ?? 0) * mult;
    const idx = m.index ?? 0;
    const prev = idx > 0 ? src[idx - 1] : '';
    const next = src[idx + whole.length] ?? '';
    const plain = !sign && !dollar && !fracDigits && !suffix && !pctTok && !bps && !times && !int?.includes(',');
    const quarter = /^Q$/i.test(prev) && abs >= 1 && abs <= 4 && !/\w/.test(src[idx - 2] ?? '');
    const unglued = (quarter || !/[A-Za-z]/.test(prev)) && !/[A-Za-z]/.test(next);
    const ratio =
      ((prev === '/' || prev === ':') && /\d/.test(src[idx - 2] ?? '')) || ((next === '/' || next === ':') && /\d/.test(src[idx + whole.length + 1] ?? ''));
    let exempt = false;
    if (plain && unglued && int && !ratio) {
      if (abs >= 1 && abs <= 10) exempt = true;
      else if (abs <= 31 && DAY_CTX_RE.test(src.slice(Math.max(0, idx - 12), idx))) exempt = true;
      else if (int.length === 4 && abs >= 2009 && abs <= 2100) {
        exempt = YEAR_CTX_RE.test(src.slice(Math.max(0, idx - 24), idx)) && YEAR_AFTER_RE.test(src.slice(idx + whole.length));
      }
    }
    out.push({ value, halfUnit, exempt, pct: Boolean(pctTok) });
  }
  return out;
}

export function extractNumbers(text: string): number[] {
  return parseNumbers(text).map((n) => n.value);
}

function figureMatchesEvidence(f: Figure, r: number, tol: number): boolean {
  if (f.value === 0 && r === 0) return true;
  return r !== 0 && Math.abs(f.value - r) <= tol * Math.abs(r);
}

function textMatches(n: ParsedNumber, p: PoolEntry, tol: number): boolean {
  if (p.pct !== n.pct) return false;
  const a = Math.abs(p.value);
  return Math.abs(n.value - p.value) <= Math.max(tol * a, Math.min(n.halfUnit, 0.1 * a));
}

type Check = { ok: true } | { ok: false; reason: RejectReason };

function checkClaim(text: string, figures: Figure[], store: EvidenceStore, tol: number, extra: PoolEntry[] = []): Check {
  let mismatch = false;
  for (const fig of figures) {
    const r = store.resolveNumber(fig.evidence, fig.path);
    if (r === undefined) return { ok: false, reason: 'unknown_evidence' };
    if (!figureMatchesEvidence(fig, r, tol)) mismatch = true;
  }
  if (mismatch) return { ok: false, reason: 'value_mismatch' };
  const pool: PoolEntry[] = [...figures.map((f) => ({ value: f.value, pct: f.unit === 'pct' })), ...extra];
  for (const n of parseNumbers(text)) {
    if (n.exempt) continue;
    if (!pool.some((p) => textMatches(n, p, tol))) return { ok: false, reason: 'unbacked_number' };
  }
  return { ok: true };
}

export function verifyReport(draft: ReportDraft, store: EvidenceStore, tol = 0.02): VerifiedReport {
  const rejected: VerifiedReport['rejected'] = [];
  const verifiedValues: PoolEntry[] = [];

  const filterClaims = (claims: Claim[]): Claim[] =>
    claims.filter((c) => {
      const r = checkClaim(c.text, c.figures, store, tol);
      if (!r.ok) {
        rejected.push({ claim: c.text, reason: r.reason });
        return false;
      }
      verifiedValues.push(...c.figures.map((f) => ({ value: f.value, pct: f.unit === 'pct' })));
      return true;
    });

  const keyPoints = filterClaims(draft.keyPoints);
  const findings = filterClaims(draft.findings);

  const agentEvents: TimelineEvent[] = [];
  for (const e of draft.agentEvents) {
    const r = checkClaim(e.summary, e.figures, store, tol);
    if (!r.ok) {
      rejected.push({ claim: e.summary, reason: r.reason });
      continue;
    }
    verifiedValues.push(...e.figures.map((f) => ({ value: f.value, pct: f.unit === 'pct' })));
    const evidence = [...new Set(e.figures.map((f) => f.evidence))] as EvidenceId[];
    agentEvents.push({ at: e.at, kind: e.kind, magnitude: e.magnitude, summary: e.summary, evidence, origin: 'agent' });
  }

  let summary = draft.summary;
  const s = checkClaim(summary, [], store, tol, verifiedValues);
  if (!s.ok) {
    rejected.push({ claim: summary, reason: s.reason });
    summary = SUMMARY_WITHHELD;
  }

  return { summary, keyPoints, findings, agentEvents, rejected };
}
