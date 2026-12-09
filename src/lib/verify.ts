import type { EvidenceId, EvidenceStore } from '@/lib/evidence';
import type { Claim, Figure, RejectReason, ReportDraft, VerifiedReport } from '@/lib/agent/report-schema';
import type { ShownLevel } from '@/lib/revisit/diff';
import type { TimelineEvent } from '@/lib/signals/events';
import type { RiskLevel } from '@/lib/signals/types';
import { inlineEvidenceIds, stripIdGroups } from '@/lib/evidence-refs';

export type { Figure, Claim, ReportDraft, VerifiedReport } from '@/lib/agent/report-schema';

/*
 * Evidence verifier (brief, Task 7). Pure, no I/O. A claim survives only if
 *  1. every figure resolves in the store (unknown_evidence),
 *  2. every figure matches the resolved value within relative tol (value_mismatch),
 *  3. every non-exempt number in its text matches a figure (unbacked_number),
 *  4. it cites evidence: at least one figure or an inline id such as "(E7)" (no_evidence; spec §6.1 step 5).
 *     Inline ids must exist in the store (unknown_evidence). Rule 4 applies to keyPoints, findings and agent events,
 *     not to the summary, which may only restate verified numbers.
 * Priority when several fail: unknown_evidence > value_mismatch > unbacked_number > no_evidence.
 *
 * Text is normalized first (NFKC, every Unicode space separator to " "), so "$5<NBSP>M" keeps its unit and full-width
 * digits are read; digits NFKC does not fold (Arabic-Indic etc.) reject the claim as unbacked_number. The normalized
 * text is what is stored and displayed, so the UI shows exactly what was verified.
 *
 * Text vs figure: N matches F if |N-F| <= max(tol*|F|, min(halfUnit, 0.1*|F|)); halfUnit = half of the last
 * displayed digit's place times the suffix multiplier ("$1.2M" -> 50,000; "38%" -> 0.5), so display rounding passes
 * but a coarse "$1M" cannot absorb 510K. Pairing: a % token (%, percent, pct) in text must match a pct figure and a pct
 * figure must be matched by a % token.
 * Evidence resolution (EvidenceStore.resolveNumber): path is dotted, own properties only; a leading "data" segment is dropped
 * unless the stored value has its own `data` key (tool results are shown to the model as {"evidence","data":...}); no path on
 * a derived { value, inputs } object reads its numeric `value`.
 * Figure vs evidence: relative tol only; both 0 matches. No ratio conversion: evidence percentages are already in
 * percent units (3.5 means 3.5%), so figure 50 never matches evidence 0.5.
 * Magnitude suffixes (optional spaces before, case-insensitive): k/m/b, word magnitudes (thousand, million, billion,
 * trillion, hundred + plurals; bn/bln/mn/mln/mm/mil/bil/mio/tn) which chain multiplicatively ("5 hundred thousand" =
 * 500000), bps, x/×, %/percent/pct. Anything else after a number ("percentage points", "per cent", "basis points",
 * "times", "Ks") is just not a recognised suffix, so the number needs backing.
 * Exemptions are an ALLOWLIST, the default is "needs backing":
 *  - integers 1..10 written bare (no sign/decimals/$/suffix/comma, not part of a ratio or fraction, not glued to a
 *    preceding letter) AND followed by optional whitespace + one of: wallet(s) holder(s) pool(s) trade(s) sell(s)
 *    sale(s) buy(s) buyer(s) seller(s) transaction(s) tx(s) event(s) signal(s) address(es) account(s) whale(s)
 *    exchange(s). End of text or punctuation after the number means it needs backing. "Q1".."Q4" tokens are exempt.
 *  - years 2009-2100, bare 4-digit, with a context word before (in/since/during/early/late/mid/Q1-4/
 *    month name) AND end/punctuation (not "-")/month/quarter after ("in 2024, the pool" ok, "in 2050 wallets" not).
 *  - window tokens 1h 6h 24h 7d 14d 30d (case-insensitive) and evidence ids (E12), stripped before parsing. The same
 *    windows in words (1 hour, 6 hours, 24 hours, 7 days, 14 days, 30 days; "24-hour", "7-day"; case-insensitive) are
 *    stripped too. Any other duration ("58 minutes", "3 days", "6.8 days") needs a figure.
 *  - wallet addresses (identifiers, not quantities), stripped before parsing: a standalone run of 32-44 base58 chars
 *    with at least 2 letters, and the shortened form "ab12..cd34" (2-8 base58 chars, "..", "..." or "…", 2-8 base58 chars,
 *    standalone, at least 2 letters per side; a side that is digits plus a recognised suffix such as "125k", "2bn", "3x" is
 *    never an address, so "5k..9k" and "12..34" stay number ranges). Nothing else.
 *  - ISO dates (2026-12-01, with optional time) stripped; month-day forms ("Dec 31") are NOT exempt, dates must be ISO.
 *  - times HH:MM (HH 0-23, MM 0-59) stripped only when followed by UTC/GMT/am/pm or preceded by "at " (any case);
 *    otherwise both parts are extracted ("Split at 60:40" is rejected).
 * Agent events additionally (after the claim checks): `at` must be an ISO date in [now - 30d, now + 1h], within a day of a
 * time recorded in the evidence it cites (an ISO string or epoch ms under a key t/at/time/timestamp/block_timestamp),
 * and `magnitude` must equal one of the event's figure values within tol; an event without figures is rejected
 * ('invalid_event').
 * Summary has no figures of its own: its numbers may match figures of claims/events that were themselves verified.
 *
 * Known limits: spelled-out numbers ("half", "twelve") are NOT caught; the Task 9 prompt must require digits.
 */

export const SUMMARY_WITHHELD = 'Summary withheld: it did not pass verification (see rejected claims).';

/*
 * Tone checks (after the number checks), deterministic: the level is computed by code and the app never gives
 * advice, so the agent's text may not either, whatever its prompt or a token name told it.
 *  - advice: phrases that tell the reader to buy, sell, hold, invest or call it a good/safe buy.
 *  - level_conflict: an overall level stated for the token ("this token is low risk", "risk level is high",
 *    "a high-risk token") that differs from the computed one, any overall level when the token is Not rated, and
 *    calling the token safe or risk-free. Statements about one signal ("liquidity is low") are not overall levels.
 */
const ADVICE_RES = [
  // "holders could sell" is a risk, not advice: only should / ought / need-to style verbs count
  /\b(?:you|we|investors?|traders?|holders?|buyers?|users?)\s+(?:should|ought\s+to|might want to|may want to|need to)\s+(?:consider\s+)?(?:buy|sell|hold|exit|avoid|invest|ape|accumulate|take\s+profits?)\b/i,
  /\b(?:i|we)\s+(?:recommend|advise|suggest)\b/i,
  /\b(?:recommend(?:ed)?|advis(?:e|ed|able))\s+(?:to\s+)?(?:buy|sell|hold|exit|avoid|invest)/i,
  /\b(?:safe|good|great|smart|bad|poor)\s+(?:to\s+(?:buy|hold|invest|ape|enter)|investment|entry(?:\s+point)?|buy|bet)\b/i,
  // not "sell signal": signals are this app's own vocabulary
  /\b(?:buy|sell|hold)\s+(?:opportunity|recommendation|rating)\b/i,
  /\b(?:worth|time\s+to)\s+(?:buy(?:ing)?|sell(?:ing)?|hold(?:ing)?|invest(?:ing)?)\b/i,
  /\b(?:strong|good)\s+buy\b/i,
  // imperatives at the start of a sentence: "Avoid this token.", "Do not buy it."
  /(?:^|[.!?;]\s+)(?:do\s+not\s+|don['’]t\s+)?(?:buy|sell|avoid|exit|hold)\s+(?:this|the|it|now)\b/i,
];
const LEVEL_WORD: Record<string, RiskLevel> = {
  low: 'Low', minimal: 'Low', medium: 'Medium', moderate: 'Medium', elevated: 'Medium', high: 'High', severe: 'High', critical: 'Critical', extreme: 'Critical',
};
const LW = '(low|minimal|medium|moderate|elevated|high|severe|critical|extreme)';
const TOKEN = '(?:(?:this|the)\\s+token|token|this\\s+coin|it)';
const ADV = '(?:fairly\\s+|very\\s+|relatively\\s+|rather\\s+)?';
const LEVEL_RES = [
  // the token itself: needs the word "risk" ("the token is low on liquidity" is not a level)
  new RegExp(`\\b${TOKEN}\\s+(?:is|looks|seems|appears|remains|stays)\\s+(?:an?\\s+)?${ADV}${LW}[\\s-]+risk\\b`, 'i'),
  new RegExp(`\\b${TOKEN}\\s+(?:carries|has|poses|shows)\\s+(?:an?\\s+)?${ADV}${LW}\\s+(?:overall\\s+)?risk\\b`, 'i'),
  // the risk or the level itself: "the risk level is high", "Risk level: Low", "overall risk is low", "risk is low overall"
  new RegExp(`\\b(?:overall\\s+)?risk\\s+level\\s*(?:is|was|remains|stays|:)\\s+${ADV}${LW}\\b`, 'i'),
  new RegExp(`\\boverall\\s+risk\\s+(?:is|was|remains|stays)\\s+${ADV}${LW}\\b`, 'i'),
  new RegExp(`\\brisk\\s+is\\s+${ADV}${LW}\\s+overall\\b`, 'i'),
  new RegExp(`\\b${LW}[\\s-]+risk\\s+(?:token|coin|asset|project|investment)\\b`, 'i'),
  new RegExp(`\\boverall\\s+${LW}[\\s-]+risk\\b`, 'i'),
];
/*
 * accusation: the data shows trades, holders and liquidity, never intent. Calling something a scam, a rug pull, fraud
 * or theft is a verdict about people that no figure can back, so such claims are dropped (data words like "pump and
 * dump" or "liquidity drop" stay allowed).
 */
const ACCUSATION_RE = /\b(?:scam(?:s|med|mer|mers|my)?|exit[\s-]scam|rug[\s-]?pull(?:s|ed|ing)?|rugg?ed|fraud(?:s|ulent|ster|sters)?|stole|stolen|steal(?:s|ing)?|theft|thie(?:f|ves)|ponzi|criminals?)\b/i;
// "it is safe to say ..." is a figure of speech, not a verdict
const SAFE_RE = /\b(?:(?:this|the)\s+token|token|this\s+coin|it)\s+(?:is|looks|seems|appears)\s+(?:completely\s+|totally\s+|relatively\s+|fairly\s+)?(?:safe(?!\s+to\s+(?:say|assume|conclude))|risk[\s-]?free|legit(?:imate)?|trustworthy)\b/i;

function checkTone(text: string, level: ShownLevel | undefined): Check {
  const advice = ADVICE_RES.map((re) => text.match(re)).find(Boolean);
  if (advice) return { ok: false, reason: 'advice', detail: advice[0] };
  const accusation = text.match(ACCUSATION_RE);
  if (accusation) return { ok: false, reason: 'accusation', detail: accusation[0] };
  const safe = text.match(SAFE_RE);
  if (safe) return { ok: false, reason: 'level_conflict', detail: safe[0] };
  if (level === undefined) return { ok: true };
  for (const re of LEVEL_RES) {
    const m = text.match(re);
    if (m && (level === 'Not rated' || LEVEL_WORD[m[1].toLowerCase()] !== level)) return { ok: false, reason: 'level_conflict', detail: m[0] };
  }
  return { ok: true };
}

interface ParsedNumber {
  raw: string; // as written in the text (trimmed); only used for the rejection detail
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
  /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?\b|\bE\d+\b|\b(?:1[hH]|6[hH]|24[hH]|7[dD]|14[dD]|30[dD])\b/g;
// standard windows written in words; the lookbehind keeps "1.6 hours" / "16 hours" from leaving a window inside another number
const WINDOW_WORDS_RE = /(?<![\d.,])(?:(?:1|6|24)(?:[ \t]+|-)hours?|(?:7|14|30)(?:[ \t]+|-)days?)(?![a-z\d])/gi;
const TIME = '(?:[01]?\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?';
const TIME_RE = new RegExp(`\\b${TIME}\\b(?=[ \\t]*(?:UTC|GMT|am|pm)\\b)|(?<=\\bat )${TIME}\\b`, 'gi');
const WORD = 'thousands?|millions?|billions?|trillions?|hundreds?|mln|mn|mm|bn|bln|mil|bil|mio|tn';
const NUM_RE = new RegExp(
  String.raw`(?<![\d.])(?:(?<!\w)([-−]))?(\$)?(?:(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?|\.(\d+))` +
    String.raw`(?:((?:[ \t]*(?:${WORD})(?![a-z]))+)|[ \t]*([kmb])(?![a-z])|[ \t]*(%|percent(?![a-z])|pct(?![a-z]))|[ \t]*(bps(?![a-z]))|[ \t]*([x×])(?![a-z]))?`,
  'gi',
);
const MULT: Record<string, number> = {
  k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, mn: 1e6, mln: 1e6, mil: 1e6, mio: 1e6, million: 1e6,
  b: 1e9, bn: 1e9, bln: 1e9, bil: 1e9, billion: 1e9, trillion: 1e12, tn: 1e12, hundred: 100,
};
const wordMult = (w: string) => MULT[w.toLowerCase().replace(/s$/, '')] ?? 1;
const WORD_RE = new RegExp(WORD, 'gi');
// wallet addresses: base58 alphabet, standalone (not glued to other letters/digits), at least 2 letters per run so digit runs and
// "5k..9k" ranges are not swallowed; a side that is digits plus a recognised magnitude/ratio suffix ("125k", "2bn", "3x", "5%") is never an address
const B58 = '[1-9A-HJ-NP-Za-km-z]';
const ci = (re: string) => re.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
const NUM_SUFFIX = `(?:${ci(WORD)}|[kKmMbB]|[xX×]|${ci('bps|percent|pct')}|%)`;
const addrRun = (len: string) => `(?=\\d*[A-Za-z]\\d*[A-Za-z])(?!\\d+${NUM_SUFFIX}(?![A-Za-z0-9]))${B58}{${len}}`;
const ADDRESS_RE = new RegExp(`(?<![A-Za-z0-9])(?:${addrRun('32,44')}|${addrRun('2,8')}(?:\\.{2,3}|…)${addrRun('2,8')})(?![A-Za-z0-9])`, 'g');
const COUNT_NOUN_RE = /^[ \t]*(?:wallets?|holders?|pools?|trades?|sells?|sales?|buys?|buyers?|sellers?|transactions?|txs?|events?|signals?|address(?:es)?|accounts?|whales?|exchanges?)(?![a-z])/i;
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const YEAR_AFTER_RE = new RegExp(`^[ \\t]*(?:$|[,.;:)!?]|(?:${MONTH}|Q[1-4])(?![a-z]))`, 'i');
// not by/from/until: "fell by 2050" or "rose from 2050" is a quantity, and quantities need a figure
const YEAR_CTX_RE = new RegExp(`(?:\\b(?:in|since|during|early|late|mid|Q[1-4])|\\b${MONTH})[\\s-]+$`, 'i');

const NON_ASCII_DIGIT_RE = /(?![0-9])\p{Nd}/u;

/** NFKC + Unicode spaces to ASCII space: what the verifier checks and what is stored. */
export function normalizeText(text: string): string {
  return text.normalize('NFKC').replace(/\p{Zs}/gu, ' ');
}

function parseNumbers(text: string): ParsedNumber[] {
  // id-only groups "(E1, E2)" go first, so a year or count before them keeps its exemption ("in 2024 (E1).")
  const src = stripIdGroups(text).replace(ADDRESS_RE, ' ').replace(STRIP_RE, ' ').replace(WINDOW_WORDS_RE, ' ').replace(TIME_RE, ' ');
  const out: ParsedNumber[] = [];
  for (const m of src.matchAll(NUM_RE)) {
    const [whole, sign, dollar, int, frac, lead, words, letter, pctTok, bps, times] = m;
    const suffix = words ?? letter;
    const mult = words ? [...words.matchAll(WORD_RE)].reduce((a, w) => a * wordMult(w[0]), 1) : letter ? wordMult(letter) : 1;
    const fracDigits = frac ?? lead;
    const abs = Number(`${int ? int.replace(/,/g, '') : '0'}${fracDigits ? `.${fracDigits}` : ''}`) * mult;
    const value = sign ? -abs : abs;
    const halfUnit = 0.5 * 10 ** -(fracDigits?.length ?? 0) * mult;
    const idx = m.index ?? 0;
    const prev = idx > 0 ? src[idx - 1] : '';
    const after = src.slice(idx + whole.length);
    const plain = !sign && !dollar && !fracDigits && !suffix && !pctTok && !bps && !times && !int?.includes(',');
    const quarter = /^Q$/i.test(prev) && abs >= 1 && abs <= 4 && !/\w/.test(src[idx - 2] ?? '');
    const ratio = ((prev === '/' || prev === ':') && /\d/.test(src[idx - 2] ?? '')) || ((after[0] === '/' || after[0] === ':') && /\d/.test(after[1] ?? ''));
    let exempt = false;
    if (plain && int && !ratio) {
      if (quarter) exempt = true;
      else if (!/[A-Za-z]/.test(prev)) {
        if (abs >= 1 && abs <= 10) exempt = COUNT_NOUN_RE.test(after);
        else if (int.length === 4 && abs >= 2009 && abs <= 2100) {
          exempt = YEAR_CTX_RE.test(src.slice(Math.max(0, idx - 24), idx)) && YEAR_AFTER_RE.test(after);
        }
      }
    }
    out.push({ raw: whole.trim(), value, halfUnit, exempt, pct: Boolean(pctTok) });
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

type Check = { ok: true } | { ok: false; reason: RejectReason; detail?: string };
const and = (a: Check, b: () => Check): Check => (a.ok ? b() : a);
const figureRef = (f: Figure) => (f.path ? `${f.evidence}.${f.path}` : f.evidence);

/** `text` must already be normalized. `cite`: the claim must cite evidence (not for the summary). */
function checkClaim(text: string, figures: Figure[], store: EvidenceStore, tol: number, cite: boolean, extra: PoolEntry[] = []): Check {
  let mismatchRef: string | undefined;
  for (const fig of figures) {
    const r = store.resolveNumber(fig.evidence, fig.path);
    if (r === undefined) return { ok: false, reason: 'unknown_evidence', detail: figureRef(fig) };
    if (!figureMatchesEvidence(fig, r, tol)) mismatchRef ??= figureRef(fig);
  }
  const inline = cite ? inlineEvidenceIds(text) : [];
  const unknownId = inline.find((id) => !store.get(id));
  if (unknownId) return { ok: false, reason: 'unknown_evidence', detail: unknownId };
  if (mismatchRef) return { ok: false, reason: 'value_mismatch', detail: mismatchRef };
  if (NON_ASCII_DIGIT_RE.test(text)) return { ok: false, reason: 'unbacked_number', detail: text.match(NON_ASCII_DIGIT_RE)?.[0] };
  const pool: PoolEntry[] = [...figures.map((f) => ({ value: f.value, pct: f.unit === 'pct' })), ...extra];
  for (const n of parseNumbers(text)) {
    if (n.exempt) continue;
    if (!pool.some((p) => textMatches(n, p, tol))) return { ok: false, reason: 'unbacked_number', detail: n.raw };
  }
  if (cite && figures.length === 0 && inline.length === 0) return { ok: false, reason: 'no_evidence' };
  return { ok: true };
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const EVENT_PAST_MS = 30 * 86_400_000;
const EVENT_FUTURE_MS = 3_600_000;

// an event's time must be near a time in what it cites: candles are daily at most, so a day either way
const EVENT_ANCHOR_MS = 86_400_000;
const STAMP_KEY_RE = /^(?:t|at|time|timestamp|block_timestamp)$/i;

/** Times recorded in an evidence value: ISO strings or epoch ms under time-like keys (`t`, `at`, ...), any depth. */
function evidenceTimes(v: unknown, out: number[] = [], depth = 0): number[] {
  if (depth > 6 || v === null || typeof v !== 'object') return out;
  for (const [k, x] of Object.entries(v)) {
    if (STAMP_KEY_RE.test(k) && !Array.isArray(v)) {
      const t = typeof x === 'string' ? Date.parse(x) : typeof x === 'number' ? x : NaN;
      if (Number.isFinite(t)) out.push(t);
    } else evidenceTimes(x, out, depth + 1);
  }
  return out;
}

function eventValid(e: ReportDraft['agentEvents'][number], store: EvidenceStore, tol: number, now: number): boolean {
  const t = ISO_RE.test(e.at) ? Date.parse(e.at) : NaN;
  if (Number.isNaN(t) || t < now - EVENT_PAST_MS || t > now + EVENT_FUTURE_MS) return false;
  if (!e.figures.some((f) => (f.value === 0 ? e.magnitude === 0 : Math.abs(e.magnitude - f.value) <= tol * Math.abs(f.value)))) return false;
  // the date must come from the data, not be made up: a recorded time within a day in the cited evidence
  const cited = new Set<string>([...e.figures.map((f) => f.evidence), ...e.evidence]);
  return [...cited].some((id) => evidenceTimes(store.get(id)?.value).some((x) => Math.abs(x - t) <= EVENT_ANCHOR_MS));
}

/** `level`: the computed level ('Not rated' when critical data is missing); with it, stated levels must agree. */
export function verifyReport(draft: ReportDraft, store: EvidenceStore, tol = 0.02, now: number = Date.now(), level?: ShownLevel): VerifiedReport {
  const rejected: VerifiedReport['rejected'] = [];
  const verifiedValues: PoolEntry[] = [];

  const filterClaims = (claims: Claim[]): Claim[] =>
    claims.flatMap((c) => {
      const text = normalizeText(c.text);
      const r = and(checkClaim(text, c.figures, store, tol, true), () => checkTone(text, level));
      if (!r.ok) {
        rejected.push({ claim: text, reason: r.reason, ...(r.detail ? { detail: r.detail } : {}) });
        return [];
      }
      verifiedValues.push(...c.figures.map((f) => ({ value: f.value, pct: f.unit === 'pct' })));
      return [{ ...c, text }];
    });

  const keyPoints = filterClaims(draft.keyPoints);
  const whyLevel = filterClaims(draft.whyLevel ?? []);
  const findings = filterClaims(draft.findings);

  const agentEvents: TimelineEvent[] = [];
  for (const e of draft.agentEvents) {
    const summary = normalizeText(e.summary);
    const r = and(checkClaim(summary, e.figures, store, tol, true), () => checkTone(summary, level));
    if (!r.ok) {
      rejected.push({ claim: summary, reason: r.reason, ...(r.detail ? { detail: r.detail } : {}) });
      continue;
    }
    if (!eventValid(e, store, tol, now)) {
      rejected.push({ claim: summary, reason: 'invalid_event' });
      continue;
    }
    verifiedValues.push(...e.figures.map((f) => ({ value: f.value, pct: f.unit === 'pct' })));
    const evidence = [...new Set(e.figures.map((f) => f.evidence))] as EvidenceId[];
    agentEvents.push({ at: e.at, kind: e.kind, magnitude: e.magnitude, summary, evidence, origin: 'agent' });
  }

  let summary = normalizeText(draft.summary);
  const s = and(checkClaim(summary, [], store, tol, false, verifiedValues), () => checkTone(summary, level));
  if (!s.ok) {
    rejected.push({ claim: summary, reason: s.reason, ...(s.detail ? { detail: s.detail } : {}) });
    summary = SUMMARY_WITHHELD;
  }

  return { summary, keyPoints, whyLevel, findings, agentEvents, rejected };
}

/** Q&A answers: the same number and tone checks as report claims, claim by claim. */
export function verifyClaims(claims: Claim[], store: EvidenceStore, level?: ShownLevel, tol = 0.02): { claims: Claim[]; rejected: VerifiedReport['rejected'] } {
  const rejected: VerifiedReport['rejected'] = [];
  const kept = claims.flatMap((c) => {
    const text = normalizeText(c.text);
    const r = and(checkClaim(text, c.figures, store, tol, true), () => checkTone(text, level));
    if (!r.ok) {
      rejected.push({ claim: text, reason: r.reason, ...(r.detail ? { detail: r.detail } : {}) });
      return [];
    }
    return [{ ...c, text }];
  });
  return { claims: kept, rejected };
}

/** Nothing the agent wrote survived: no claim, finding or event, and the summary was withheld. */
export function isEmptyReport(r: VerifiedReport): boolean {
  return r.summary === SUMMARY_WITHHELD && !r.keyPoints.length && !r.findings.length && !r.agentEvents.length;
}
