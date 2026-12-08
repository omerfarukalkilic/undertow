import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { AnalysisResult } from '@/lib/analyze';
import type { PoolSnap, TokenSnapshot } from '@/lib/collect';
import { getEnv } from '@/lib/env';
import { type Evidence, EvidenceStore } from '@/lib/evidence';
import { checkCoverage } from '@/lib/report-state';
import { priceCard, usageCostUsd } from '@/lib/store/limits';
import { verifyClaims } from '@/lib/verify';
import { buildAskSystemPrompt, buildAskUserMessage, MAX_ASK_TOOL_CALLS } from './prompt';
import { claimSchema, type Claim, type VerifiedReport } from './report-schema';
import { type AgentUsage, type AnthropicLike, buildDigest, feedbackText, getClient, type TraceEntry, usageOf } from './run';
import { dataTools, formatIssues, inputSchema, runTool } from './tools';

/*
 * Q&A about an existing report (cached or archived): the agent reads the report and its evidence, may call up to
 * MAX_ASK_TOOL_CALLS data tools, and answers with claims that go through the same verifier as the report. It never
 * starts a new analysis and never changes the stored report: tool results land in a copy of the evidence store.
 */

export const MAX_ASK_COST_USD = 0.08;
const MAX_TOKENS = 2500;
// against the route's 90 s maxDuration, leaving time to settle the budget and refund the quota
const DEADLINE_MS = 60_000;
// no data tool starts after this: one tool can take ~30 s (CoinGecko timeout plus retries)
const TOOL_DEADLINE_MS = 40_000;
const HARD_STOP_MS = 75_000;
const CALL_TIMEOUT_MS = 40_000;
const CHARS_PER_TOKEN = 3;
const MAX_TURNS = MAX_ASK_TOOL_CALLS + 3;

const SUBMIT = 'submit_answer';
const TOOL_LIMIT_RESULT = 'TOOL_LIMIT_REACHED: call submit_answer now';
const NOT_EXECUTED = 'NOT_EXECUTED';
const REMINDER = 'You have not called submit_answer. Answer now by calling submit_answer; do not write it as text.';
const FEEDBACK_END = 'Call submit_answer again with the full answer. Keep the claims that passed unchanged; fix or remove the listed ones. Do not call any data tool.';
// a verifier-feedback round starts only while there is time for one more call before the deadline
const FEEDBACK_BY_MS = 35_000;

export const DECLINED = ['advice', 'off_topic', 'no_data'] as const;
export type AskDeclined = (typeof DECLINED)[number];

const answerSchema = z
  .object({
    claims: z.array(claimSchema).max(4),
    declined: z.enum(DECLINED).optional(),
  })
  .refine((a) => a.declined !== undefined || a.claims.length > 0, 'claims needs at least 1 claim unless declined is set');

const submitTool: Anthropic.Tool = {
  name: SUBMIT,
  description: 'Deliver the answer. Call exactly once. Every claim is checked by a verifier; claims that fail are not shown.',
  input_schema: inputSchema(answerSchema),
  cache_control: { type: 'ephemeral' },
};

export interface AskAnswer {
  claims: Claim[];
  declined?: AskDeclined;
  rejected: VerifiedReport['rejected'];
  /** evidence the tools fetched for this answer (ids continue after the report's own) */
  evidence: Evidence[];
  trace: TraceEntry[];
}
export type AskError = 'no_answer' | 'api_error' | 'budget_limit' | 'deadline';
export interface AskResult {
  answer: AskAnswer | null;
  error?: AskError;
  costUsd: number;
  usage: AgentUsage;
}

export interface AskInput {
  result: AnalysisResult;
  question: string;
  client?: AnthropicLike;
  budgetUsd?: number;
  now?: () => number;
}

/** Enough of a snapshot for the tools: the pools recorded in the report's evidence (pool tools only accept those). */
function snapshotFrom(result: AnalysisResult): TokenSnapshot {
  const pools = result.evidence
    .filter((e) => e.source === 'coingecko:token_pools' && e.value !== null && typeof e.value === 'object' && typeof (e.value as { address?: unknown }).address === 'string')
    .map((e) => ({ ...(e.value as PoolSnap), evidenceId: e.id }));
  return { mint: result.mint, name: result.name, symbol: result.symbol, pools, availability: result.availability };
}

export async function runAsk(input: AskInput): Promise<AskResult> {
  const { result, question, budgetUsd = MAX_ASK_COST_USD, now = Date.now } = input;
  const startedAt = now();
  const client = input.client ?? getClient();
  const model = getEnv().ANTHROPIC_MODEL;
  let store: EvidenceStore;
  try {
    store = EvidenceStore.from(result.evidence);
  } catch (err) {
    console.error('[runAsk] stored evidence unusable', err instanceof Error ? err.message : '');
    return { answer: null, error: 'no_answer', costUsd: 0, usage: { apiCalls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } };
  }
  const baseCount = result.evidence.length;
  const snapshot = snapshotFrom(result);
  const ctx = { mint: result.mint, store, snapshot };
  const shownLevel = checkCoverage(result.signals).rated ? result.level : ('Not rated' as const);

  const r = result.report;
  const report = r ? { summary: r.summary, keyPoints: r.keyPoints.map((k) => k.text), findings: r.findings.map((f) => f.text) } : null;
  const signals = result.signals.map(({ id, status, severity, summary, evidence, value }) => ({ id, status, severity, summary, evidence, value }));
  const events = result.timeline.map(({ at, kind, magnitude, summary, evidence }) => ({ at, kind, magnitude, summary, evidence }));

  const tools: Anthropic.Tool[] = [...dataTools, submitTool];
  const system: Anthropic.TextBlockParam[] = [{ type: 'text', text: buildAskSystemPrompt(), cache_control: { type: 'ephemeral' } }];
  const messages: Anthropic.MessageParam[] = [
    { role: 'user', content: buildAskUserMessage(report, signals, shownLevel, events, store.list(), buildDigest(snapshot, store), question) },
  ];

  const trace: TraceEntry[] = [];
  const usage: AgentUsage = { apiCalls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  let costUsd = 0;
  let toolCalls = 0;
  let reminded = false;
  let corrected = false;
  // one verifier-feedback round, like the report agent: the first draft is the fallback if anything fails after it
  let firstDraft: AskAnswer | null = null;
  let sinceChars = JSON.stringify({ system, tools, messages }).length;
  let lastTokens = 0;

  const done = (answer: AskAnswer | null, error?: AskError): AskResult => {
    if (!answer && firstDraft) return { answer: firstDraft, costUsd, usage };
    return error ? { answer, error, costUsd, usage } : { answer, costUsd, usage };
  };
  // worst case of the next call: every input token at the full rate, full max_tokens out
  const worst = () => {
    const tokens = lastTokens + sinceChars / CHARS_PER_TOKEN;
    const card = priceCard(model, tokens);
    return (tokens * card.input + MAX_TOKENS * card.output) / 1e6;
  };
  const append = (m: Anthropic.MessageParam) => {
    messages.push(m);
    sinceChars += JSON.stringify(m).length;
  };

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const elapsed = now() - startedAt;
    if (elapsed > DEADLINE_MS) return done(null, 'deadline');
    if (costUsd + worst() > budgetUsd) return done(null, 'budget_limit');

    let res: Anthropic.Message;
    const worstUsd = worst();
    usage.apiCalls += 1;
    try {
      res = await client.messages.create(
        { model, max_tokens: MAX_TOKENS, thinking: { type: 'adaptive' }, tool_choice: { type: 'auto' }, system, tools, messages },
        { timeout: Math.min(CALL_TIMEOUT_MS, HARD_STOP_MS - elapsed), maxRetries: 0 },
      );
    } catch (err) {
      const e = err as { status?: number; message?: string } | null;
      console.error('[runAsk]', e?.status ?? '', e?.message);
      // a failed or timed-out call may still be billed: book its worst case
      costUsd += worstUsd;
      return done(null, 'api_error');
    }

    if (res.usage) {
      const u = usageOf(res.usage);
      costUsd += usageCostUsd(u, model);
      usage.inputTokens += u.input_tokens;
      usage.outputTokens += u.output_tokens;
      usage.cacheReadTokens += u.cache_read_input_tokens;
      usage.cacheWriteTokens += u.cache_creation_input_tokens;
      lastTokens = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens + u.output_tokens;
    } else {
      costUsd += worstUsd;
      lastTokens += sinceChars / CHARS_PER_TOKEN + MAX_TOKENS;
    }
    sinceChars = 0;
    const blocks = Array.isArray(res.content) ? res.content : [];
    messages.push({ role: 'assistant', content: blocks.length ? blocks : [{ type: 'text', text: '(no content)' }] });

    const uses = blocks.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    const submit = uses.find((b) => b.name === SUBMIT);
    if (submit) {
      const parsed = answerSchema.safeParse(submit.input);
      if (parsed.success) {
        const { claims, declined } = parsed.data;
        const verified = declined ? { claims: [], rejected: [] } : verifyClaims(claims, store, shownLevel);
        // only the evidence an answer cites goes back to the page (a tool result the answer does not use is not shown)
        const cited = new Set(verified.claims.flatMap((c) => c.figures.map((f) => f.evidence as string)));
        for (const c of verified.claims) for (const m of c.text.matchAll(/\bE[1-9]\d*\b/g)) cited.add(m[0]);
        const evidence = store.list().slice(baseCount).filter((e) => cited.has(e.id));
        const answer: AskAnswer = { claims: verified.claims, ...(declined ? { declined } : {}), rejected: verified.rejected, evidence, trace };
        // the rewrite is kept only if it keeps at least as many claims: a worse one never replaces a better first draft
        if (firstDraft) return done(answer.claims.length >= firstDraft.claims.length ? answer : firstDraft);
        if (!declined && verified.rejected.length > 0 && now() - startedAt < FEEDBACK_BY_MS) {
          firstDraft = answer;
          const content: Anthropic.ToolResultBlockParam[] = uses.map((b) =>
            b.id === submit.id
              ? { type: 'tool_result', tool_use_id: b.id, is_error: true, content: feedbackText(verified.rejected, FEEDBACK_END) }
              : { type: 'tool_result', tool_use_id: b.id, is_error: true, content: NOT_EXECUTED },
          );
          append({ role: 'user', content });
          continue;
        }
        return done(answer);
      }
    }

    if (res.stop_reason !== 'tool_use' || uses.length === 0) {
      if (reminded) return done(null, 'no_answer');
      reminded = true;
      const content: Anthropic.ContentBlockParam[] = uses.map((b) => ({ type: 'tool_result', tool_use_id: b.id, is_error: true, content: NOT_EXECUTED }));
      content.push({ type: 'text', text: REMINDER });
      append({ role: 'user', content });
      continue;
    }

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const b of uses) {
      if (b.name === SUBMIT) {
        // here only an invalid submit: one correction
        if (corrected) return done(null, 'no_answer');
        corrected = true;
        const parsed = answerSchema.safeParse(b.input);
        results.push({ type: 'tool_result', tool_use_id: b.id, is_error: true, content: parsed.success ? NOT_EXECUTED : formatIssues(parsed.error) });
      } else if (firstDraft || toolCalls >= MAX_ASK_TOOL_CALLS || now() - startedAt > TOOL_DEADLINE_MS) {
        results.push({ type: 'tool_result', tool_use_id: b.id, is_error: true, content: TOOL_LIMIT_RESULT });
      } else {
        toolCalls += 1;
        const before = store.list().length;
        const out = await runTool(b.name, b.input, ctx);
        trace.push({ tool: b.name, input: b.input, evidenceAdded: store.list().slice(before).map((e) => e.id) });
        results.push({ type: 'tool_result', tool_use_id: b.id, content: out });
      }
    }
    append({ role: 'user', content: results });
  }
  return done(null, 'no_answer');
}
