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
 * Text vs figure: N matches F if |N-F| <= max(tol*|F|, halfUnit); halfUnit = half of the last displayed digit's
 * place times the suffix multiplier ("$1.2M" -> 50,000; "38%" -> 0.5; "3.5x" -> 0.05), so display rounding passes.
 * Figure vs evidence: relative tol only; both 0 matches. Percent rule: figures carry no unit, so x100 applies when
 * the resolved value is in [0,1], |figure| > 1 and figure ~ resolved*100 within tol (evidence 0.38 <-> figure 38).
 * Exempt text numbers: plain integers 1..10, plain 4-digit years 2000-2100; ISO dates, HH:MM times and evidence ids
 * (E12) are stripped before parsing.
 * Summary has no figures of its own: its numbers may match figures of claims/events that were themselves verified.
 */

export const SUMMARY_WITHHELD = 'Summary withheld: it contained a figure we could not verify.';

interface ParsedNumber {
  value: number;
  halfUnit: number;
  exempt: boolean;
}

const STRIP_RE = /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?\b|\b\d{1,2}:\d{2}(?::\d{2})?\b|\bE\d+\b/g;
const NUM_RE = /(?<![\w.,])([-−])?(\$)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?:([KkMmBb])(?![A-Za-z])|(%)|(x)(?![A-Za-z]))?/g;
const MULT: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 };

function parseNumbers(text: string): ParsedNumber[] {
  const out: ParsedNumber[] = [];
  for (const m of text.replace(STRIP_RE, ' ').matchAll(NUM_RE)) {
    const [, sign, dollar, int, frac, suffix, pct, times] = m;
    const mult = suffix ? MULT[suffix.toLowerCase()] : 1;
    const abs = Number(`${int.replace(/,/g, '')}${frac ? `.${frac}` : ''}`) * mult;
    const value = sign ? -abs : abs;
    const halfUnit = 0.5 * 10 ** -(frac?.length ?? 0) * mult;
    const plain = !sign && !dollar && !frac && !suffix && !pct && !times && !int.includes(',');
    const exempt = plain && ((abs >= 1 && abs <= 10) || (int.length === 4 && abs >= 2000 && abs <= 2100));
    out.push({ value, halfUnit, exempt });
  }
  return out;
}

export function extractNumbers(text: string): number[] {
  return parseNumbers(text).map((n) => n.value);
}

function figureMatchesEvidence(f: number, r: number, tol: number): boolean {
  if (f === 0 && r === 0) return true;
  if (r !== 0 && Math.abs(f - r) <= tol * Math.abs(r)) return true;
  if (r >= 0 && r <= 1 && Math.abs(f) > 1 && r !== 0 && Math.abs(f - r * 100) <= tol * (r * 100)) return true;
  return false;
}

type Check = { ok: true; figures: Figure[] } | { ok: false; reason: RejectReason };

function checkClaim(text: string, figures: Figure[], store: EvidenceStore, tol: number, extra: number[] = []): Check {
  let mismatch = false;
  for (const fig of figures) {
    const r = store.resolveNumber(fig.evidence, fig.path);
    if (r === undefined) return { ok: false, reason: 'unknown_evidence' };
    if (!figureMatchesEvidence(fig.value, r, tol)) mismatch = true;
  }
  if (mismatch) return { ok: false, reason: 'value_mismatch' };
  const pool = [...figures.map((f) => f.value), ...extra];
  for (const n of parseNumbers(text)) {
    if (n.exempt) continue;
    if (!pool.some((v) => Math.abs(n.value - v) <= Math.max(tol * Math.abs(v), n.halfUnit))) {
      return { ok: false, reason: 'unbacked_number' };
    }
  }
  return { ok: true, figures };
}

export function verifyReport(draft: ReportDraft, store: EvidenceStore, tol = 0.02): VerifiedReport {
  const rejected: VerifiedReport['rejected'] = [];
  const verifiedValues: number[] = [];

  const filterClaims = (claims: Claim[]): Claim[] =>
    claims.filter((c) => {
      const r = checkClaim(c.text, c.figures, store, tol);
      if (!r.ok) {
        rejected.push({ claim: c.text, reason: r.reason });
        return false;
      }
      verifiedValues.push(...c.figures.map((f) => f.value));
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
    verifiedValues.push(...e.figures.map((f) => f.value));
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
