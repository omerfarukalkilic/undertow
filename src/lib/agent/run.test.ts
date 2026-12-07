import type Anthropic from '@anthropic-ai/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cg } from '@/lib/coingecko/client';
import type { TokenSnapshot } from '@/lib/collect';
import { EvidenceStore } from '@/lib/evidence';
import { priceCard, usageCostUsd } from '@/lib/store/limits';
import { buildDigest, runAgent, type AnthropicLike } from './run';

vi.mock('@/lib/env', () => ({ getEnv: () => ({ ANTHROPIC_MODEL: 'claude-opus-5-5' }) }));
vi.mock('@/lib/coingecko/client', () => ({
  cg: { poolTrades: vi.fn(), poolOhlcv: vi.fn(), topHolders: vi.fn(), holdersChart: vi.fn(), poolDetails: vi.fn(), walletTrades: vi.fn() },
}));

const HOLDER = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';
const POOL = 'POOLaddr1111111111111111111111111111111111';

const snapshot = {
  mint: 'MINT',
  name: 'Tok',
  symbol: 'TOK',
  pools: [{ address: POOL, name: 'TOK / SOL', reserveUsd: 1234, volumeUsd: { h24: 99 }, poolCreatedAt: '2026-12-01T00:00:00Z', evidenceId: 'E1' }],
  availability: { pools: 'ok' },
} as unknown as TokenSnapshot;

const usage = { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

type Block = Anthropic.ContentBlock;
let seq = 0;
const toolUse = (name: string, input: unknown): Block => ({ type: 'tool_use', id: `tu_${++seq}`, name, input }) as Block;
const text = (t: string): Block => ({ type: 'text', text: t, citations: null }) as Block;
const msg = (content: Block[], stop_reason: Anthropic.StopReason = 'tool_use', u = usage): Anthropic.Message =>
  ({ id: `msg_${++seq}`, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason, stop_sequence: null, usage: u }) as unknown as Anthropic.Message;

/** Messages API protocol rules every request must satisfy. */
function checkProtocol(req: Anthropic.MessageCreateParamsNonStreaming): void {
  const ms = req.messages;
  expect(ms[0]?.role).toBe('user');
  const blocksOf = (m: Anthropic.MessageParam) => (typeof m.content === 'string' ? [] : m.content);
  ms.forEach((m, i) => {
    expect(typeof m.content === 'string' ? m.content.length : m.content.length, `message ${i} is empty`).toBeGreaterThan(0);
    const uses = blocksOf(m).filter((b): b is Anthropic.ToolUseBlockParam => b.type === 'tool_use');
    const results = blocksOf(m).filter((b) => b.type === 'tool_result');
    if (i > 0 && ms[i - 1].role === m.role) {
      // only a pause_turn continuation may put two assistant messages in a row, and only after one without tool_use
      expect(m.role, `message ${i}: two ${m.role} messages in a row`).toBe('assistant');
      expect(blocksOf(ms[i - 1]).some((b) => b.type === 'tool_use'), `message ${i}: tool_use left unanswered`).toBe(false);
    }
    if (m.role === 'assistant') {
      expect(results, `message ${i}: tool_result in assistant message`).toHaveLength(0);
      const next = ms[i + 1];
      if (uses.length && next) {
        expect(next.role, `message ${i + 1}: tool_use must be answered by user`).toBe('user');
        const head = blocksOf(next).slice(0, uses.length) as Anthropic.ToolResultBlockParam[];
        expect(head.map((b) => [b.type, b.tool_use_id]), `message ${i + 1}: tool_results`).toEqual(uses.map((u) => ['tool_result', u.id]));
      }
    } else if (results.length) {
      const prev = ms[i - 1];
      expect(prev?.role === 'assistant' && blocksOf(prev).some((b) => b.type === 'tool_use'), `message ${i}: stray tool_result`).toBe(true);
    }
  });
}

let violations: string[] = [];
type Step = Anthropic.Message | Error;
function fakeClient(steps: Step[]) {
  const requests: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const client: AnthropicLike = {
    messages: {
      create: async (params) => {
        // snapshot the request: the loop keeps mutating its messages array
        requests.push(structuredClone(params));
        // collected, not thrown: runAgent would turn a throw here into api_error and hide it
        try {
          checkProtocol(params);
        } catch (e) {
          violations.push(`request ${requests.length}: ${(e as Error).message}`);
        }
        const s = steps.shift();
        if (!s) throw new Error('fake client: no more responses');
        if (s instanceof Error) throw s;
        return s;
      },
    },
  };
  return { client, requests };
}

const validDraft = {
  summary: 'Risk is driven by concentration.',
  keyPoints: [
    { text: 'One wallet holds a lot (E1).', figures: [] },
    { text: 'Liquidity is thin (E1).', figures: [] },
    { text: 'Trading is quiet (E1).', figures: [] },
  ],
  findings: [],
  agentEvents: [],
};
const invalidDraft = { summary: 'x', keyPoints: [], findings: [], agentEvents: [] };

let store: EvidenceStore;
const base = () => ({ snapshot, signals: [], level: 'High' as const, events: [], store });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(cg.topHolders).mockResolvedValue([{ rank: 1, address: HOLDER, percentage: 20 }] as never);
  violations = [];
  store = new EvidenceStore();
  store.add('coingecko:token_pools', 'Pool TOK / SOL', { reserveUsd: 1234 });
});

afterEach(() => {
  expect(violations).toEqual([]);
});

const toolResults = (req: Anthropic.MessageCreateParamsNonStreaming) => {
  const last = req.messages.at(-1)!;
  expect(last.role).toBe('user');
  return (last.content as Anthropic.ContentBlockParam[]).filter((b): b is Anthropic.ToolResultBlockParam => b.type === 'tool_result');
};

describe('runAgent', () => {
  it('tool call then submit_report → draft returned, trace length 1, cost > 0', async () => {
    const { client, requests } = fakeClient([msg([toolUse('get_top_holders', {})]), msg([toolUse('submit_report', validDraft)])]);
    const r = await runAgent({ ...base(), client });
    expect(r.error).toBeUndefined();
    expect(r.draft).toEqual(validDraft);
    expect(r.trace).toEqual([{ tool: 'get_top_holders', input: {}, evidenceAdded: ['E2'] }]);
    expect(r.costUsd).toBeGreaterThan(0);
    expect(requests).toHaveLength(2);
    expect(requests[0].model).toBe('claude-opus-5-5');
    expect(requests[0].max_tokens).toBe(6000);
  });

  it('reports API call count and token totals for the cost log', async () => {
    const u2 = { input_tokens: 300, output_tokens: 50, cache_read_input_tokens: 900, cache_creation_input_tokens: 40 };
    const { client } = fakeClient([msg([toolUse('get_top_holders', {})]), msg([toolUse('submit_report', validDraft)], 'tool_use', u2)]);
    const r = await runAgent({ ...base(), client });
    expect(r.usage).toEqual({ apiCalls: 2, inputTokens: 1300, outputTokens: 250, cacheReadTokens: 900, cacheWriteTokens: 40 });
  });

  it('usage is reported on error paths too', async () => {
    const { client } = fakeClient([msg([text('no')], 'end_turn'), msg([text('still no')], 'end_turn')]);
    const r = await runAgent({ ...base(), client });
    expect(r.error).toBe('no_report');
    expect(r.usage).toMatchObject({ apiCalls: 2, inputTokens: 2000, outputTokens: 400 });
  });

  it('stops with deadline (not budget_limit) once the wall-clock deadline has passed (route maxDuration is 300 s)', async () => {
    let t = 0;
    const { client, requests } = fakeClient([msg([toolUse('get_top_holders', {})]), msg([toolUse('submit_report', validDraft)])]);
    const r = await runAgent({ ...base(), client, now: () => (t += 100_000) });
    expect(r.error).toBe('deadline');
    expect(requests).toHaveLength(1);
  });

  it('deadlines count from the request start: slow data collection leaves no time → deadline, no API call', async () => {
    const { client, requests } = fakeClient([msg([toolUse('submit_report', validDraft)])]);
    const r = await runAgent({ ...base(), client, now: () => 300_000, startedAt: 60_000 });
    expect(r.error).toBe('deadline');
    expect(requests).toHaveLength(0);
  });

  it('a late call gets a timeout that ends before the hard stop, and no retry when two would not fit', async () => {
    const options: Array<{ timeout?: number; maxRetries?: number } | undefined> = [];
    const { client: inner } = fakeClient([msg([toolUse('submit_report', validDraft)])]);
    const client: AnthropicLike = { messages: { create: (p, o) => (options.push(o), inner.messages.create(p)) } };
    await runAgent({ ...base(), client, now: () => 140_000, startedAt: 0 }); // 115 s left before the hard stop
    expect(options[0]).toEqual({ timeout: 90_000, maxRetries: 0 });
    options.length = 0;
    const { client: inner2 } = fakeClient([msg([toolUse('submit_report', validDraft)])]);
    await runAgent({ ...base(), client: { messages: { create: (p, o) => (options.push(o), inner2.messages.create(p)) } }, now: () => 10_000, startedAt: 0 });
    expect(options[0]).toEqual({ timeout: 90_000, maxRetries: 1 });
    // two full attempts fit (180 s left) but not with the SDK's backoff sleep between them: no retry
    options.length = 0;
    const { client: inner3 } = fakeClient([msg([toolUse('submit_report', validDraft)])]);
    await runAgent({ ...base(), client: { messages: { create: (p, o) => (options.push(o), inner3.messages.create(p)) } }, now: () => 75_000, startedAt: 0 });
    expect(options[0]).toEqual({ timeout: 90_000, maxRetries: 0 });
  });

  it('7 non-submit tool calls → error tool_limit', async () => {
    const steps = Array.from({ length: 7 }, () => msg([toolUse('get_top_holders', {})]));
    const { client, requests } = fakeClient(steps);
    const r = await runAgent({ ...base(), client });
    expect(r.error).toBe('tool_limit');
    expect(r.draft).toBeNull();
    expect(r.trace).toHaveLength(6);
    expect(cg.topHolders).toHaveBeenCalledTimes(6);
    expect(requests).toHaveLength(7);
    // the 7th request carries the "submit now" turn
    const lastUser = requests[6].messages.at(-1)!.content as Anthropic.ContentBlockParam[];
    expect(lastUser.some((b) => b.type === 'text' && /submit_report now/.test(b.text))).toBe(true);
  });

  it('invalid report twice → invalid_report', async () => {
    const { client, requests } = fakeClient([msg([toolUse('submit_report', invalidDraft)]), msg([toolUse('submit_report', invalidDraft)])]);
    const r = await runAgent({ ...base(), client });
    expect(r.error).toBe('invalid_report');
    expect(r.draft).toBeNull();
    expect(requests).toHaveLength(2);
    const [res] = toolResults(requests[1]);
    expect(res.is_error).toBe(true);
    expect(String(res.content)).toMatch(/INVALID_INPUT/);
  });

  it('invalid report then valid → draft returned', async () => {
    const { client } = fakeClient([msg([toolUse('submit_report', invalidDraft)]), msg([toolUse('submit_report', validDraft)])]);
    const r = await runAgent({ ...base(), client });
    expect(r.draft).toEqual(validDraft);
  });

  it('end_turn without submit twice → no_report', async () => {
    const { client, requests } = fakeClient([msg([text('hi')], 'end_turn'), msg([text('still no')], 'end_turn')]);
    const r = await runAgent({ ...base(), client });
    expect(r.error).toBe('no_report');
    expect(requests).toHaveLength(2);
  });

  it('max_tokens / refusal count as end_turn without submit', async () => {
    const { client } = fakeClient([msg([text('cut')], 'max_tokens'), msg([], 'refusal')]);
    const r = await runAgent({ ...base(), client });
    expect(r.error).toBe('no_report');
  });

  it('max_tokens with a truncated submit_report → tool_result for that id, then the reminder', async () => {
    const cut = toolUse('submit_report', { summary: 'x' });
    const { client, requests } = fakeClient([msg([cut], 'max_tokens'), msg([toolUse('submit_report', validDraft)])]);
    const r = await runAgent({ ...base(), client });
    expect(r.draft).toEqual(validDraft);
    const last = requests[1].messages.at(-1)!;
    expect(last.role).toBe('user');
    const content = last.content as Anthropic.ContentBlockParam[];
    expect(content[0]).toEqual({ type: 'tool_result', tool_use_id: (cut as Anthropic.ToolUseBlock).id, is_error: true, content: 'OUTPUT_TRUNCATED: resend submit_report, shorter' });
    expect(content[1]).toMatchObject({ type: 'text', text: expect.stringMatching(/submit_report/) });
  });

  it('end_turn with an unexecuted tool_use → NOT_EXECUTED tool_result before the reminder', async () => {
    const t = toolUse('get_top_holders', {});
    const { client, requests } = fakeClient([msg([t], 'refusal'), msg([toolUse('submit_report', validDraft)])]);
    await runAgent({ ...base(), client });
    const content = requests[1].messages.at(-1)!.content as Anthropic.ContentBlockParam[];
    expect(content[0]).toMatchObject({ type: 'tool_result', tool_use_id: (t as Anthropic.ToolUseBlock).id, is_error: true, content: 'NOT_EXECUTED' });
    expect(cg.topHolders).not.toHaveBeenCalled();
  });

  it('empty assistant content is replaced by a placeholder text block', async () => {
    const { client, requests } = fakeClient([msg([], 'end_turn'), msg([toolUse('submit_report', validDraft)])]);
    const r = await runAgent({ ...base(), client });
    expect(r.draft).toEqual(validDraft);
    expect(requests[1].messages[1]).toEqual({ role: 'assistant', content: [{ type: 'text', text: '(no content)' }] });
  });

  it('missing usage is booked as worst case and does not crash', async () => {
    const noUsage = { ...msg([toolUse('get_top_holders', {})]), usage: undefined } as unknown as Anthropic.Message;
    const { client } = fakeClient([noUsage, msg([toolUse('submit_report', validDraft)])]);
    const r = await runAgent({ ...base(), client });
    expect(r.draft).toEqual(validDraft);
    // worst case includes max_tokens × $20/MTok = $0.12
    expect(r.costUsd).toBeGreaterThan(0.12);
  });

  it('unexpected throw while handling a response → api_error with cost so far', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = msg([toolUse('get_top_holders', {})]);
    Object.defineProperty(bad, 'stop_reason', { get: () => { throw new Error('boom'); } });
    const { client } = fakeClient([bad]);
    const r = await runAgent({ ...base(), client });
    expect(r.error).toBe('api_error');
    expect(r.costUsd).toBeCloseTo((1000 * 4 + 200 * 20) / 1e6);
    spy.mockRestore();
  });

  it('api throws → api_error with partial cost', async () => {
    const err = Object.assign(new Error('overloaded'), { status: 529 });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client } = fakeClient([msg([toolUse('get_top_holders', {})]), err]);
    const r = await runAgent({ ...base(), client });
    expect(r.error).toBe('api_error');
    expect(r.costUsd).toBeCloseTo((1000 * 4 + 200 * 20) / 1e6);
    expect(r.trace).toHaveLength(1);
    expect(spy).toHaveBeenCalledWith('[runAgent]', 529, 'overloaded');
    spy.mockRestore();
  });

  it('request never sets tool_choice other than auto', async () => {
    const { client, requests } = fakeClient([
      msg([toolUse('get_top_holders', {})]),
      msg([text('done?')], 'end_turn'),
      msg([toolUse('submit_report', invalidDraft)]),
      msg([toolUse('submit_report', validDraft)]),
    ]);
    await runAgent({ ...base(), client });
    expect(requests).toHaveLength(4);
    for (const req of requests) {
      expect(req.tool_choice).toEqual({ type: 'auto' });
      expect(req.thinking).toEqual({ type: 'adaptive' });
    }
  });

  it('tiny budget → budget_limit, no call made beyond budget', async () => {
    const { client, requests } = fakeClient([msg([toolUse('submit_report', validDraft)])]);
    const r = await runAgent({ ...base(), client, budgetUsd: 0.01 });
    expect(r.error).toBe('budget_limit');
    expect(r.draft).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it('budget allowing one more call sends the submit-now turn, then stops with budget_limit', async () => {
    const big = { input_tokens: 2000, output_tokens: 6000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const { client, requests } = fakeClient([msg([toolUse('get_top_holders', {})], 'tool_use', big), msg([toolUse('get_top_holders', {})], 'tool_use', big)]);
    // first call ≈ $0.128, worst case per call ≈ $0.13: room for 2 calls but not 3
    const r = await runAgent({ ...base(), client, budgetUsd: 0.3 });
    expect(r.error).toBe('budget_limit');
    expect(requests).toHaveLength(2);
    const lastUser = requests[1].messages.at(-1)!.content as Anthropic.ContentBlockParam[];
    expect(lastUser.some((b) => b.type === 'text' && /submit_report now/.test(b.text))).toBe(true);
    expect(r.costUsd).toBeLessThanOrEqual(0.3);
  });

  it('$0.5 with realistic usage reaches 6 tool calls without forcing submit early', async () => {
    const real = { input_tokens: 8000, output_tokens: 800, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const steps = [...Array.from({ length: 6 }, () => msg([toolUse('get_top_holders', {})], 'tool_use', real)), msg([toolUse('submit_report', validDraft)], 'tool_use', real)];
    const { client, requests } = fakeClient(steps);
    const r = await runAgent({ ...base(), client, budgetUsd: 0.5 });
    expect(r.draft).toEqual(validDraft);
    expect(r.trace).toHaveLength(6);
    expect(requests).toHaveLength(7);
    const budgetNudge = (req: Anthropic.MessageCreateParamsNonStreaming) =>
      req.messages.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === 'text' && /budget nearly used/i.test(b.text)));
    expect(requests.slice(0, 6).some(budgetNudge)).toBe(false);
  });

  it('two tool_use blocks in one turn both get tool_results in one user message', async () => {
    const a = toolUse('get_top_holders', {});
    const b = toolUse('get_pool_details', { pool: 'NOPE' });
    const { client, requests } = fakeClient([msg([a, b]), msg([toolUse('submit_report', validDraft)])]);
    const r = await runAgent({ ...base(), client });
    expect(r.draft).toEqual(validDraft);
    const res = toolResults(requests[1]);
    expect(res.map((x) => x.tool_use_id)).toEqual([(a as Anthropic.ToolUseBlock).id, (b as Anthropic.ToolUseBlock).id]);
    expect(res[1].content).toBe('UNKNOWN_POOL');
    expect(r.trace.map((t) => t.tool)).toEqual(['get_top_holders', 'get_pool_details']);
    expect(r.trace[1].evidenceAdded).toEqual([]);
  });

  it('blocks beyond the tool limit get TOOL_LIMIT_REACHED and are not executed', async () => {
    const { client, requests } = fakeClient([
      msg([toolUse('get_top_holders', {}), toolUse('get_top_holders', {}), toolUse('get_top_holders', {})]),
      msg([toolUse('submit_report', validDraft)]),
    ]);
    const r = await runAgent({ ...base(), client, maxToolCalls: 2 });
    expect(r.draft).toEqual(validDraft);
    expect(cg.topHolders).toHaveBeenCalledTimes(2);
    const res = toolResults(requests[1]);
    expect(res).toHaveLength(3);
    expect(res[2]).toMatchObject({ is_error: true, content: 'TOOL_LIMIT_REACHED: call submit_report now' });
  });

  it('thinking blocks are preserved verbatim in the next request', async () => {
    const thinking = { type: 'thinking', thinking: '', signature: 'sig-abc' } as Block;
    const redacted = { type: 'redacted_thinking', data: 'opaque' } as Block;
    const first = msg([thinking, text('looking'), redacted, toolUse('get_top_holders', {})]);
    const { client, requests } = fakeClient([first, msg([toolUse('submit_report', validDraft)])]);
    await runAgent({ ...base(), client });
    const assistant = requests[1].messages.at(-2)!;
    expect(assistant.role).toBe('assistant');
    expect(assistant.content).toEqual(first.content);
  });

  it('submit_report plus another tool in the same turn, valid → finish immediately', async () => {
    const { client, requests } = fakeClient([msg([toolUse('get_top_holders', {}), toolUse('submit_report', validDraft)])]);
    const r = await runAgent({ ...base(), client });
    expect(r.draft).toEqual(validDraft);
    expect(requests).toHaveLength(1);
    expect(r.trace.every((t) => t.tool !== 'submit_report')).toBe(true);
  });

  it('submit_report invalid plus another tool → both answered, other executed', async () => {
    const { client, requests } = fakeClient([
      msg([toolUse('get_top_holders', {}), toolUse('submit_report', invalidDraft)]),
      msg([toolUse('submit_report', invalidDraft)]),
    ]);
    const r = await runAgent({ ...base(), client });
    expect(r.error).toBe('invalid_report');
    const res = toolResults(requests[1]);
    expect(res).toHaveLength(2);
    expect(res[0].is_error).toBeUndefined();
    expect(res[1].is_error).toBe(true);
    expect(r.trace).toHaveLength(1);
  });

  it('pause_turn is re-sent as-is, at most 2 times', async () => {
    const paused = msg([text('working')], 'pause_turn');
    const { client, requests } = fakeClient([paused, msg([toolUse('submit_report', validDraft)])]);
    const r = await runAgent({ ...base(), client });
    expect(r.draft).toEqual(validDraft);
    expect(requests).toHaveLength(2);
    expect(requests[1].messages.at(-1)).toEqual({ role: 'assistant', content: paused.content });

    const many = fakeClient([msg([], 'pause_turn'), msg([], 'pause_turn'), msg([], 'pause_turn')]);
    const r2 = await runAgent({ ...base(), client: many.client });
    expect(r2.error).toBe('no_report');
    expect(many.requests).toHaveLength(3);
  });

  it('cache_control on the last tool and on the system block', async () => {
    const { client, requests } = fakeClient([msg([toolUse('submit_report', validDraft)])]);
    await runAgent({ ...base(), client });
    const req = requests[0];
    const tools = req.tools as Anthropic.Tool[];
    expect(tools.at(-1)!.cache_control).toEqual({ type: 'ephemeral' });
    expect(tools.slice(0, -1).every((t) => t.cache_control === undefined)).toBe(true);
    expect(Array.isArray(req.system)).toBe(true);
    expect((req.system as Anthropic.TextBlockParam[])[0].cache_control).toEqual({ type: 'ephemeral' });
  });

  it('user message digest carries evidence values with their ids', async () => {
    const { client, requests } = fakeClient([msg([toolUse('submit_report', validDraft)])]);
    await runAgent({ ...base(), client });
    const first = requests[0].messages[0].content as string;
    expect(first).toContain('Risk level (fixed by code, do not change): High');
    expect(first).toContain('"E1"');
    expect(first).toContain('1234');
    expect(first).toContain(POOL);
  });

  it('digest lists derived evidence first and keeps it when raw records fill the cap', async () => {
    const big = new EvidenceStore();
    for (let i = 0; i < 40; i++) big.add('coingecko:raw', `raw ${i}`, { blob: 'x'.repeat(900) });
    const d1 = big.add('derived:top10_share', 'Top holders share', { value: 47.5, inputs: ['E1'] });
    const d2 = big.add('derived:event_dev_sell', 'Developer sells', { value: 0, inputs: [] });
    const digest = buildDigest(snapshot, big);
    expect(digest.evidenceValues.slice(0, 2).map((e) => e.id)).toEqual([d1, d2]);
    expect(digest.evidenceValues[2].id).toBe('E1');
    expect(JSON.stringify(digest).length).toBeLessThan(14_000);
    expect(digest.evidenceValues.length).toBeLessThan(42); // the cap still applies
  });

  it('prices the call on the configured model card', async () => {
    const u = { input_tokens: 1e6, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const { client } = fakeClient([msg([toolUse('submit_report', validDraft)], 'tool_use', u)]);
    const r = await runAgent({ ...base(), client, budgetUsd: 100 });
    expect(r.costUsd).toBe(4); // Opus card ($4/M input) from the mocked ANTHROPIC_MODEL
  });
});

describe('runAgent verifier feedback', () => {
  // E2 holds 5.7, but the text says 5.7% and the figure has no unit pct
  const badDraft = {
    ...validDraft,
    findings: [{ text: 'Top holder owns 5.7% of supply.', figures: [{ value: 5.7, evidence: 'E2', path: 'pct' }] }],
  };
  beforeEach(() => {
    store.add('coingecko:top_holders', 'Top holder', { pct: 5.7 });
  });
  const goodFixed = { ...validDraft, findings: [] };
  const feedbackOf = (req: Anthropic.MessageCreateParamsNonStreaming) => String(toolResults(req)[0].content);

  it('rejected claim: VERIFICATION_FAILED tool_result with reason, number and hint; second draft returned', async () => {
    const u2 = { input_tokens: 500, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const first = msg([toolUse('submit_report', badDraft)]);
    const { client, requests } = fakeClient([first, msg([toolUse('submit_report', goodFixed)], 'tool_use', u2)]);
    const r = await runAgent({ ...base(), client });
    expect(r.draft).toEqual(goodFixed);
    expect(r.error).toBeUndefined();
    expect(r.feedback).toBe(true);
    expect(r.rejectedFirst).toBe(1);
    expect(r.usage).toMatchObject({ apiCalls: 2, inputTokens: 1500, outputTokens: 300 });
    expect(requests).toHaveLength(2);
    const res = toolResults(requests[1])[0];
    expect(res.is_error).toBeUndefined();
    const t = feedbackOf(requests[1]);
    expect(t.startsWith('VERIFICATION_FAILED')).toBe(true);
    expect(t).toContain('unbacked_number');
    expect(t).toContain('(5.7%)');
    expect(t).toContain('unit "pct"');
    expect(t).toContain('new tool calls');
  });

  it('a clean first draft needs no feedback call', async () => {
    const { client, requests } = fakeClient([msg([toolUse('submit_report', validDraft)])]);
    const r = await runAgent({ ...base(), client });
    expect(r.draft).toEqual(validDraft);
    expect(r.feedback).toBeUndefined();
    expect(r.usage?.apiCalls).toBe(1);
    expect(requests).toHaveLength(1);
  });

  it('feedback is used once: a second draft with rejections is returned as is', async () => {
    const { client, requests } = fakeClient([msg([toolUse('submit_report', badDraft)]), msg([toolUse('submit_report', badDraft)])]);
    const r = await runAgent({ ...base(), client });
    expect(r.draft).toEqual(badDraft);
    expect(requests).toHaveLength(2);
  });

  const fallbackCases: Array<[string, () => Step]> = [
    ['api error', () => new Error('boom')],
    ['end_turn without submit', () => msg([text('done')], 'end_turn')],
    ['schema-invalid submit', () => msg([toolUse('submit_report', invalidDraft)])],
  ];
  it.each(fallbackCases)('%s after feedback → first draft, no error', async (_n, second) => {
    const steps = [msg([toolUse('submit_report', badDraft)]), second(), msg([toolUse('submit_report', goodFixed)])];
    const { client } = fakeClient(steps);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await runAgent({ ...base(), client });
    err.mockRestore();
    expect(r.feedback).toBe(true);
    expect(r.draft).toEqual(badDraft);
    expect(r.error).toBeUndefined();
  });

  it('data tool after feedback gets TOOL_LIMIT_RESULT, and a later valid submit is returned', async () => {
    const { client, requests } = fakeClient([
      msg([toolUse('submit_report', badDraft)]),
      msg([toolUse('get_top_holders', {})]),
      msg([toolUse('submit_report', goodFixed)]),
    ]);
    const r = await runAgent({ ...base(), client });
    expect(feedbackOf(requests[2])).toContain('TOOL_LIMIT_REACHED');
    expect(vi.mocked(cg.topHolders)).not.toHaveBeenCalled();
    expect(r.draft).toEqual(goodFixed);
  });

  it('data tool twice after feedback → first draft, no error', async () => {
    const { client } = fakeClient([msg([toolUse('submit_report', badDraft)]), msg([toolUse('get_top_holders', {})]), msg([toolUse('get_top_holders', {})])]);
    const r = await runAgent({ ...base(), client });
    expect(r.draft).toEqual(badDraft);
    expect(r.error).toBeUndefined();
  });

  it('a data tool in the rejected submit message still runs and is answered', async () => {
    const { client, requests } = fakeClient([msg([toolUse('submit_report', badDraft), toolUse('get_top_holders', {})]), msg([toolUse('submit_report', goodFixed)])]);
    const r = await runAgent({ ...base(), client });
    const results = toolResults(requests[1]);
    expect(results).toHaveLength(2);
    expect(String(results[0].content)).toContain('VERIFICATION_FAILED');
    expect(results[1].is_error).toBeUndefined();
    expect(r.trace).toHaveLength(1);
  });

  it('a second draft that keeps less than the first → first draft returned', async () => {
    // the rewrite fixes the bad finding but breaks all three key points (unknown evidence) and the summary
    const worse = { ...goodFixed, summary: 'Sold $9M.', keyPoints: validDraft.keyPoints.map((k) => ({ ...k, text: k.text.replace('E1', 'E99') })) };
    const { client } = fakeClient([msg([toolUse('submit_report', badDraft)]), msg([toolUse('submit_report', worse)])]);
    const r = await runAgent({ ...base(), client });
    expect(r.feedback).toBe(true);
    expect(r.draft).toEqual(badDraft);
  });

  it('deadline passing after feedback → first draft', async () => {
    let t = 0;
    const { client, requests } = fakeClient([msg([toolUse('submit_report', badDraft)]), msg([toolUse('submit_report', goodFixed)])]);
    // now() calls: startedAt, loop top, verify, room check (all within the deadline), then the loop top after the feedback is past 120 s
    const r = await runAgent({ ...base(), client, now: () => (t += (t < 4 ? 1 : 200_000)) });
    expect(r.feedback).toBe(true);
    expect(r.draft).toEqual(badDraft);
    expect(r.error).toBeUndefined();
    expect(requests).toHaveLength(1);
  });

  it('no room (deadline) → first draft returned at once, no feedback', async () => {
    let t = 0;
    const { client, requests } = fakeClient([msg([toolUse('submit_report', badDraft)])]);
    const r = await runAgent({ ...base(), client, now: () => (t += t < 2 ? 1 : 200_000) });
    expect(r.draft).toEqual(badDraft);
    expect(r.feedback).toBeUndefined();
    expect(requests).toHaveLength(1);
  });

  it('no room (budget) → first draft returned at once, no feedback', async () => {
    const big = { input_tokens: 100_000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const { client, requests } = fakeClient([msg([toolUse('submit_report', badDraft)], 'tool_use', big), msg([toolUse('submit_report', goodFixed)])]);
    const r = await runAgent({ ...base(), client, budgetUsd: 0.8 });
    expect(r.draft).toEqual(badDraft);
    expect(r.feedback).toBeUndefined();
    expect(requests).toHaveLength(1);
  });

  it('budget stop after feedback → first draft', async () => {
    const big = { input_tokens: 100_000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    // room for exactly the call as estimated right after the first response; the feedback message then tips it over
    const model = 'claude-opus-5-5';
    const tokens = big.input_tokens + big.output_tokens;
    const card = priceCard(model, tokens);
    const budgetUsd = usageCostUsd(big, model) + (tokens * card.input + 6000 * card.output) / 1e6 + 0.0002;
    const { client, requests } = fakeClient([msg([toolUse('submit_report', badDraft)], 'tool_use', big), msg([toolUse('submit_report', goodFixed)])]);
    const r = await runAgent({ ...base(), client, budgetUsd });
    expect(requests).toHaveLength(1);
    expect(r.feedback).toBe(true);
    expect(r.draft).toEqual(badDraft);
    expect(r.error).toBeUndefined();
  });

  it('claim text in the feedback is escaped and clipped', async () => {
    const long = `<b>${'x'.repeat(400)} 9.9%`;
    const draft = { ...validDraft, findings: [{ text: long, figures: [] }] };
    const { client, requests } = fakeClient([msg([toolUse('submit_report', draft)]), msg([toolUse('submit_report', goodFixed)])]);
    await runAgent({ ...base(), client });
    const t = feedbackOf(requests[1]);
    expect(t).toContain('&lt;b&gt;');
    expect(t).not.toContain('<b>');
    expect(t).not.toContain('x'.repeat(250));
  });
});
