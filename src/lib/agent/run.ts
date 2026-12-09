import Anthropic from '@anthropic-ai/sdk';
import type { TokenSnapshot } from '@/lib/collect';
import { getEnv } from '@/lib/env';
import type { EvidenceId, EvidenceStore } from '@/lib/evidence';
import type { TimelineEvent } from '@/lib/signals/events';
import type { RiskLevel } from '@/lib/signals/types';
import { MAX_ANALYSIS_COST_USD, priceCard, usageCostUsd } from '@/lib/store/limits';
import { SUMMARY_WITHHELD, verifyReport } from '@/lib/verify';
import { buildSystemPrompt, buildUserMessage, escapeUntrusted, MAX_TOOL_CALLS, type UserMessageSignal } from './prompt';
import { reportDraftSchema, type RejectReason, type ReportDraft, type VerifiedReport } from './report-schema';
import { agentTools, runTool } from './tools';
import { isTradedPool, rankPools } from '@/lib/coingecko/top-pool';

/** The one SDK method the loop needs; injected in tests. */
export interface AnthropicLike {
  messages: { create(params: Anthropic.MessageCreateParamsNonStreaming, options?: { timeout?: number; maxRetries?: number }): Promise<Anthropic.Message> };
}

export type AgentError = 'no_report' | 'invalid_report' | 'tool_limit' | 'api_error' | 'budget_limit' | 'deadline';
export interface TraceEntry {
  tool: string;
  input: unknown;
  evidenceAdded: EvidenceId[];
}
/** Totals for the per-analysis log line: Messages API requests sent and the tokens they reported. */
export interface AgentUsage {
  apiCalls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}
export interface AgentResult {
  draft: ReportDraft | null;
  error?: AgentError;
  costUsd: number;
  trace: TraceEntry[];
  /** Always set by runAgent; optional so injected test agents may omit it. */
  usage?: AgentUsage;
  /** True when the report went back once with VERIFICATION_FAILED (the follow-up call may still not have run); rejectedFirst is then the first draft's rejected count. */
  feedback?: boolean;
  rejectedFirst?: number;
}

export interface RunAgentInput {
  snapshot: TokenSnapshot;
  signals: UserMessageSignal[];
  level: RiskLevel;
  /** labels of critical checks that failed: the level is provisional (not rated) */
  criticalMissing?: string[];
  events: Array<Pick<TimelineEvent, 'at' | 'kind' | 'magnitude' | 'summary' | 'evidence'>>;
  store: EvidenceStore;
  client?: AnthropicLike;
  maxToolCalls?: number;
  budgetUsd?: number;
  now?: () => number; // injected in tests
  /** when the request started (before data collection): deadlines count from here, not from the agent's start */
  startedAt?: number;
}

const MAX_TOKENS = 6000;
// Times count from the request's start (collection included), against the route's 300 s maxDuration: no new API call
// after DEADLINE_MS ('deadline' error), and every call's timeout (retry included) ends by HARD_STOP_MS, which leaves
// time for analyze's finally to settle the budget and refund the quota. A run Vercel kills would skip both.
const DEADLINE_MS = 150_000;
const HARD_STOP_MS = 255_000;
const CALL_TIMEOUT_MS = 90_000;
const MIN_CALL_MS = 20_000;
const RETRY_SLEEP_MS = 10_000;
const MAX_PAUSES = 2;
const CHARS_PER_TOKEN = 3;
const MIN_TYPICAL_OUTPUT = 1500;

const SUBMIT_REPORT = 'submit_report';
const TOOL_LIMIT_RESULT = 'TOOL_LIMIT_REACHED: call submit_report now';
const TRUNCATED_RESULT = 'OUTPUT_TRUNCATED: resend submit_report, shorter';
const NOT_EXECUTED_RESULT = 'NOT_EXECUTED';
const EMPTY_CONTENT = '(no content)';
const SUBMIT_NOW_TOOLS = 'Tool call limit reached. Do not call any more data tools. Call submit_report now with your report.';
const SUBMIT_NOW_BUDGET = 'Analysis budget nearly used. Do not call any more data tools. Call submit_report now with your report.';
const REMINDER = 'You have not called submit_report. Deliver the report now by calling submit_report; do not write it as text.';

const CLAIM_CHARS = 200;
const FEEDBACK_END =
  'Resubmit the full report with submit_report. Keep the claims that passed unchanged; fix or remove the listed ones. Do not make any new tool calls.';

const RECORD_CHARS = 600;
const DIGEST_CHARS = 12_000;

let defaultClient: AnthropicLike | undefined;
export function getClient(): AnthropicLike {
  // created lazily so tests (and pages that never run the agent) need no key. SDK defaults (10 min, 2 retries)
  // could outlive the route's 300 s maxDuration, and then the finally that settles budget and refunds quota never runs.
  return (defaultClient ??= new Anthropic({ apiKey: getEnv().ANTHROPIC_API_KEY, timeout: 90_000, maxRetries: 1 }));
}

function compactJson(v: unknown, max: number): string {
  let s: string;
  try {
    s = JSON.stringify(v) ?? 'null';
  } catch {
    s = '"[unserializable]"';
  }
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Snapshot digest for the user message: token basics plus evidence values (capped) with their E-ids. */
export function buildDigest(snapshot: TokenSnapshot, store: EvidenceStore) {
  // main pool first (rankPools); `counted: false` = a reserve that barely trades, left out of the liquidity total
  const pools = rankPools(snapshot.pools).slice(0, 5).map((p) => ({
    address: p.address,
    name: p.name,
    reserveUsd: p.reserveUsd,
    volumeUsd24h: p.volumeUsd?.h24 ?? null,
    counted: isTradedPool(p),
    createdAt: p.poolCreatedAt,
    evidence: p.evidenceId,
  }));
  const evidenceValues: Array<{ id: EvidenceId; label: string; value: string }> = [];
  let used = 0;
  // code-computed (derived) entries first: the cap must never cut them in favour of raw records
  const all = store.list();
  const ordered = [...all.filter((e) => e.source.startsWith('derived:')), ...all.filter((e) => !e.source.startsWith('derived:'))];
  for (const ev of ordered) {
    const value = compactJson(ev.value, RECORD_CHARS);
    const cost = value.length + ev.label.length + 32;
    if (used + cost > DIGEST_CHARS) break;
    used += cost;
    evidenceValues.push({ id: ev.id, label: ev.label, value });
  }
  return {
    token: { mint: snapshot.mint, name: snapshot.name, symbol: snapshot.symbol },
    pools,
    poolCount: snapshot.pools.length,
    availability: snapshot.availability,
    evidenceValues,
  };
}

/** One-line fix for a rejected claim; for unbacked_number the hint follows the offending token. */
function fixHint(r: VerifiedReport['rejected'][number]): string {
  const hints: Record<RejectReason, string> = {
    unknown_evidence: 'check that the evidence id exists and that path points to a number inside it',
    value_mismatch: 'the figure value must equal the number at that evidence path; copy it exactly',
    unbacked_number: 'give every number in the text a figure with the same value, or remove the number',
    no_evidence: 'add a figure, or cite an existing evidence id in the text such as (E7)',
    invalid_event: 'at must be an ISO timestamp ending in Z within the last 30 days, magnitude must equal one of the figure values, and the event needs a figure',
    advice: 'never advise buying, selling, holding or whether it is safe or a good investment; describe what the data shows',
    level_conflict: 'do not state an overall risk level or call the token safe; the level is computed by code and shown separately',
    accusation: 'do not call anything a scam, rug pull, fraud or theft; say what the data shows (for example "the developer wallet sold $201K")',
  };
  if (r.reason !== 'unbacked_number' || !r.detail) return hints[r.reason];
  if (/%|percent|pct/i.test(r.detail)) return 'a "%" number needs a figure with unit "pct" and the same value (24.8 for 24.8%); a figure with unit pct must be a percentage';
  if (r.detail.includes('$')) return 'a USD amount needs a figure with the full value and no unit "pct"; do not mark a USD figure as pct';
  return 'give this number a figure with the same value, or remove it; clock times and dates must not be written in text, and a duration other than the standard windows (24h, 7d, "24 hours", "7 days") needs a figure or must be removed';
}

export function feedbackText(rejected: VerifiedReport['rejected'], end = FEEDBACK_END): string {
  const lines = rejected.map((r, i) => {
    const claim = escapeUntrusted(r.claim.length > CLAIM_CHARS ? `${r.claim.slice(0, CLAIM_CHARS - 1)}…` : r.claim);
    const detail = r.detail ? ` (${escapeUntrusted(r.detail)})` : '';
    return `${i + 1}. "${claim}" -> ${r.reason}${detail}: ${fixHint(r)}`;
  });
  return `VERIFICATION_FAILED: ${rejected.length} claim(s) were rejected by the evidence verifier:\n${lines.join('\n')}\n${end}`;
}

export const usageOf = (u: Anthropic.Usage) => ({
  input_tokens: u.input_tokens,
  output_tokens: u.output_tokens,
  cache_read_input_tokens: u.cache_read_input_tokens ?? 0,
  cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0,
});

export async function runAgent(input: RunAgentInput): Promise<AgentResult> {
  const { snapshot, signals, level, criticalMissing = [], events, store, maxToolCalls = MAX_TOOL_CALLS, budgetUsd = MAX_ANALYSIS_COST_USD, now = Date.now } = input;
  const startedAt = input.startedAt ?? now();
  // what the reader sees: a level only when the critical checks ran (stated levels in the text must agree with it)
  const shownLevel = criticalMissing.length ? ('Not rated' as const) : level;
  const client = input.client ?? getClient();
  const model = getEnv().ANTHROPIC_MODEL;
  const ctx = { mint: snapshot.mint, store, snapshot };

  const tools: Anthropic.Tool[] = agentTools.map((t, i) => (i === agentTools.length - 1 ? { ...t, cache_control: { type: 'ephemeral' } } : t));
  const system: Anthropic.TextBlockParam[] = [{ type: 'text', text: buildSystemPrompt(), cache_control: { type: 'ephemeral' } }];
  const messages: Anthropic.MessageParam[] = [
    { role: 'user', content: buildUserMessage(buildDigest(snapshot, store), signals, level, events, store.list(), criticalMissing) },
  ];

  const trace: TraceEntry[] = [];
  let costUsd = 0;
  let toolCalls = 0;
  let forced: 'tool_limit' | 'budget_limit' | null = null;
  let correctionUsed = false;
  let reminderUsed = false;
  let pauses = 0;
  // one verifier-feedback round per analysis; the first valid draft is the fallback if anything goes wrong after it
  let feedbackUsed = false;
  let feedbackNudged = false;
  let firstDraft: ReportDraft | null = null;
  let rejectedFirst = 0;
  // estimate inputs: the last response's token counts plus chars appended since
  let lastTokens: number | null = null;
  let outputSum = 0;
  let responses = 0;
  let sinceChars = JSON.stringify({ system, tools, messages }).length;
  const totals: AgentUsage = { apiCalls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

  // how much of a draft survives verification (claims, findings, events, and the summary)
  const kept = (d: ReportDraft): number => {
    const r = verifyReport(d, store, undefined, now(), shownLevel);
    return r.keyPoints.length + (r.whyLevel?.length ?? 0) + r.findings.length + r.agentEvents.length + (r.summary === SUMMARY_WITHHELD ? 0 : 1);
  };
  const done = (draft: ReportDraft | null, error?: AgentError): AgentResult => {
    // after a feedback round the result is never worse than the first draft: any failure returns it without an error
    if (!draft && firstDraft) {
      draft = firstDraft;
      error = undefined;
    }
    const extra = feedbackUsed ? { feedback: true, rejectedFirst } : {};
    return error ? { draft, error, costUsd, trace, usage: { ...totals }, ...extra } : { draft, costUsd, trace, usage: { ...totals }, ...extra };
  };
  const fail = (err: unknown): AgentResult => {
    const e = err as { status?: number; message?: string } | null;
    console.error('[runAgent]', e?.status ?? '', e?.message);
    return done(null, 'api_error');
  };
  const append = (m: Anthropic.MessageParam) => {
    messages.push(m);
    sinceChars += JSON.stringify(m).length;
  };
  const inputEstimate = () => (lastTokens ?? 0) + sinceChars / CHARS_PER_TOKEN;
  // pre-call estimates bill every token at the full input rate (cache reads are cheaper, so this rounds up) on the
  // model's card, same table as usageCostUsd; Haiku's tier is picked from the estimated prompt size
  const card = () => priceCard(model, inputEstimate());
  // hard stop: worst case of the next call (full max_tokens)
  const worst = () => (inputEstimate() * card().input + MAX_TOKENS * card().output) / 1e6;
  // lookahead: a typical call after this one (observed average output, floor 1500)
  const typical = () => {
    const out = Math.max(responses ? outputSum / responses : 0, MIN_TYPICAL_OUTPUT);
    return ((inputEstimate() + out) * card().input + out * card().output) / 1e6;
  };

  for (;;) {
    const elapsed = now() - startedAt;
    if (elapsed > DEADLINE_MS) return done(null, 'deadline');
    // the call (and its retry, if both fit) must end before the hard stop
    const left = HARD_STOP_MS - elapsed;
    if (left < MIN_CALL_MS) return done(null, 'deadline');
    const callTimeout = Math.min(CALL_TIMEOUT_MS, left);
    // a retry only when both attempts and the SDK's backoff sleep (up to 8 s) fit before the hard stop
    const callOptions = { timeout: callTimeout, maxRetries: left >= 2 * callTimeout + RETRY_SLEEP_MS ? 1 : 0 };
    if (costUsd + worst() > budgetUsd) return done(null, 'budget_limit');
    // no room for a typical call after this one: make this the last one and ask for the report now
    const last = messages.at(-1)!;
    if (!forced && costUsd + worst() + typical() > budgetUsd && last.role === 'user') {
      const prev = typeof last.content === 'string' ? [{ type: 'text' as const, text: last.content }] : last.content;
      last.content = [...prev, { type: 'text', text: SUBMIT_NOW_BUDGET }];
      sinceChars += SUBMIT_NOW_BUDGET.length + 32;
      forced = 'budget_limit';
      if (costUsd + worst() > budgetUsd) return done(null, 'budget_limit');
    }

    const worstUsd = worst();
    const worstTokens = inputEstimate() + MAX_TOKENS;
    let res: Anthropic.Message;
    totals.apiCalls += 1;
    try {
      res = await client.messages.create({
        model,
        max_tokens: MAX_TOKENS,
        thinking: { type: 'adaptive' },
        tool_choice: { type: 'auto' },
        system,
        tools,
        messages,
      }, callOptions);
    } catch (err) {
      return fail(err);
    }

    try {
      if (res.usage) {
        const usage = usageOf(res.usage);
        costUsd += usageCostUsd(usage, model);
        totals.inputTokens += usage.input_tokens;
        totals.outputTokens += usage.output_tokens;
        totals.cacheReadTokens += usage.cache_read_input_tokens;
        totals.cacheWriteTokens += usage.cache_creation_input_tokens;
        lastTokens = usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens + usage.output_tokens;
        outputSum += usage.output_tokens;
      } else {
        // no usage reported: book the worst case
        costUsd += worstUsd;
        lastTokens = worstTokens;
        outputSum += MAX_TOKENS;
      }
      responses += 1;
      sinceChars = 0;
      const blocks = Array.isArray(res.content) ? res.content : [];
      // full content, thinking/redacted_thinking included and in order (required for tool use with thinking);
      // the API rejects an empty assistant message, so an empty response gets a placeholder text block
      messages.push({ role: 'assistant', content: blocks.length ? blocks : [{ type: 'text', text: EMPTY_CONTENT }] });

      if (res.stop_reason === 'pause_turn') {
        if (++pauses > MAX_PAUSES) return done(null, forced ?? 'no_report');
        continue;
      }

      const uses = blocks.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
      const submits = uses.filter((b) => b.name === SUBMIT_REPORT);
      let feedbackFor: { id: string; text: string } | null = null;
      for (const s of submits) {
        const parsed = reportDraftSchema.safeParse(s.input);
        if (!parsed.success) continue;
        // the second submission is kept only if it is not worse than the first: a rewrite that loses more than it
        // fixes would otherwise replace a better report (analyze verifies the chosen one again)
        if (feedbackUsed) return done(firstDraft && kept(firstDraft) > kept(parsed.data) ? firstDraft : parsed.data);
        const { rejected } = verifyReport(parsed.data, store, undefined, now(), shownLevel);
        // no room for another call: return now, the loop would only stop on its next check
        const room = now() - startedAt <= DEADLINE_MS && costUsd + worst() <= budgetUsd;
        if (!rejected.length || !room) return done(parsed.data);
        firstDraft = parsed.data;
        rejectedFirst = rejected.length;
        feedbackFor = { id: s.id, text: feedbackText(rejected) };
        break;
      }

      if (res.stop_reason !== 'tool_use' || uses.length === 0) {
        // end_turn, max_tokens, refusal or anything else without a valid submit
        if (forced || feedbackUsed) return done(null, forced ?? 'no_report');
        if (reminderUsed) return done(null, 'no_report');
        reminderUsed = true;
        // a (possibly truncated) tool_use still needs its tool_result before any other content
        const note = res.stop_reason === 'max_tokens' ? TRUNCATED_RESULT : NOT_EXECUTED_RESULT;
        const content: Anthropic.ContentBlockParam[] = uses.map((b) => ({ type: 'tool_result', tool_use_id: b.id, is_error: true, content: note }));
        content.push({ type: 'text', text: REMINDER });
        append({ role: 'user', content });
        continue;
      }

      // every tool_use block gets a tool_result in the next user message
      const results: Anthropic.ToolResultBlockParam[] = [];
      let invalidSubmit = false;
      for (const b of uses) {
        if (feedbackFor && b.id === feedbackFor.id) {
          results.push({ type: 'tool_result', tool_use_id: b.id, content: feedbackFor.text });
        } else if (b.name === SUBMIT_REPORT) {
          invalidSubmit = true;
          results.push({ type: 'tool_result', tool_use_id: b.id, is_error: true, content: await runTool(SUBMIT_REPORT, b.input, ctx) });
        } else if (forced || feedbackUsed || toolCalls >= maxToolCalls) {
          results.push({ type: 'tool_result', tool_use_id: b.id, is_error: true, content: TOOL_LIMIT_RESULT });
        } else {
          toolCalls += 1;
          const before = store.list().length;
          const out = await runTool(b.name, b.input, ctx);
          trace.push({ tool: b.name, input: b.input, evidenceAdded: store.list().slice(before).map((e) => e.id) });
          results.push({ type: 'tool_result', tool_use_id: b.id, content: out });
        }
      }

      if (feedbackFor) {
        feedbackUsed = true;
        append({ role: 'user', content: results });
        continue;
      }
      if (invalidSubmit) {
        if (correctionUsed || feedbackUsed) return done(null, 'invalid_report');
        correctionUsed = true;
      } else if (forced) {
        // the "submit now" turn was already sent and still no report
        return done(null, forced);
      }

      const content: Anthropic.ContentBlockParam[] = [...results];
      if (feedbackUsed) {
        // data tools were refused after the feedback; one more turn to resubmit, then the first draft is returned
        if (feedbackNudged) return done(null, 'no_report');
        feedbackNudged = true;
        content.push({ type: 'text', text: SUBMIT_NOW_TOOLS });
      }
      if (!forced && !feedbackUsed && toolCalls >= maxToolCalls) {
        forced = 'tool_limit';
        content.push({ type: 'text', text: SUBMIT_NOW_TOOLS });
      }
      append({ role: 'user', content });
    } catch (err) {
      // unexpected failure while handling the response: report it like an API error, with the cost so far
      return fail(err);
    }
  }
}
