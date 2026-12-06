import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentResult, RunAgentInput } from '@/lib/agent/run';
import type { ReportDraft } from '@/lib/agent/report-schema';
import { collectTokenData } from '@/lib/collect';
import { EvidenceStore } from '@/lib/evidence';
import { TOKEN_PROGRAM, type RpcLike } from '@/lib/solana/rpc';
import { MemoryKV } from '@/lib/store/kv';
import { analyzeToken, type AnalysisResult } from './analyze';
import { RESULT_CAP_BYTES, RESULT_TARGET_BYTES } from './slim-evidence';

// Busy-token size check: recorded JUP fixtures served through the real collector (fetch + rpc stubbed, no LLM).
process.env.COINGECKO_API_KEY = 'test-key';
process.env.COINGECKO_API_PLAN = 'pro';

const MINT = 'MINT_JUP';
const fx = (n: string) => JSON.parse(readFileSync(join(process.cwd(), 'tests/fixtures', n), 'utf8'));
const res = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

// the fixture holds 100 trades; serve 4 full pages of 300 (the collector's maxPages), each row with its own tx hash
function tradePage(cursor: string | null) {
  const page = cursor ? Number(cursor) : 0;
  const base = fx('jup.trades.json');
  const data = Array.from({ length: 300 }, (_, i) => {
    const n = page * 300 + i;
    const row = structuredClone(base.data[i % base.data.length]);
    row.attributes.tx_hash = `redacted-tx-${String(n).padStart(5, '0')}`;
    row.attributes.block_timestamp = new Date(Date.parse('2026-12-06T12:00:00Z') - n * 60_000).toISOString();
    return row;
  });
  return { data, meta: { next_cursor: page < 3 ? String(page + 1) : null } };
}

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      const u = new URL(String(url));
      const p = u.pathname;
      if (/\/tokens\/[^/]+\/pools$/.test(p)) return res(fx('jup.pools.json'));
      if (p.endsWith('/info')) return res(fx('jup.info.json'));
      if (p.endsWith('/top_holders')) return res(fx('jup.top_holders.json'));
      if (p.endsWith('/holders_chart')) return res(fx('jup.holders_chart.d7.json'));
      if (p.includes('/ohlcv/')) return res(fx('jup.ohlcv_hour.json'));
      if (p.endsWith('/trades')) return res(tradePage(u.searchParams.get('cursor')));
      if (/\/pools\/[^/]+$/.test(p)) return res(fx('pool.details.json'));
      throw new Error(`unrouted ${p}`);
    }),
  );
}
const mintAcct = { owner: TOKEN_PROGRAM, data: { parsed: { type: 'mint', info: { mintAuthority: null, freezeAuthority: null, decimals: 6, supply: '1000' } } } };
const rpc = { getAccountInfo: vi.fn(() => ({ send: async () => ({ value: mintAcct }) })), getTokenAccountsByOwner: vi.fn() } as unknown as RpcLike;

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Runs the whole analysis; `store` is the complete evidence the agent and verifier saw. */
async function runJup(draftOf: (i: RunAgentInput) => ReportDraft) {
  stubFetch();
  let store!: EvidenceStore;
  const collect = (mint: string, s: EvidenceStore) => {
    store = s;
    return collectTokenData(mint, s, { rpc });
  };
  const agent = vi.fn(async (input: RunAgentInput): Promise<AgentResult> => ({ draft: draftOf(input), costUsd: 0.1, trace: [] }));
  const out = await analyzeToken(MINT, { kv: new MemoryKV(), wallet: 'WALLET_A', plan: 'free', collect, agent });
  return { result: out.result as AnalysisResult, store };
}

/** Cites the derived liquidity value plus one number out of the top-pool trades and OHLCV records. */
export function figureDraft(input: RunAgentInput): ReportDraft {
  const liq = input.signals.find((s) => s.id === 'liquidity')!;
  const derived = liq.evidence.find((id) => input.store.get(id)?.source === 'derived:liquidity')!;
  const find = (source: string) => input.store.list().find((e) => e.source === source)!;
  const trades = find('coingecko:pool_trades');
  const ohlcv = find('coingecko:pool_ohlcv');
  const fig = (evidence: string, path: string) => ({ value: input.store.resolveNumber(evidence, path)!, evidence: evidence as `E${number}`, path });
  const claim = {
    text: 'Liquidity is backed by the pool list.',
    figures: [fig(derived, 'value'), fig(trades.id, 'items.0.volumeUsd'), fig(ohlcv.id, 'items.0.close')],
  };
  return { summary: 'Overall fine.', keyPoints: [claim, claim, claim], findings: [], agentEvents: [] };
}

describe('result size (JUP-like: 1200 trades, 20 pools, 40 holders, 1000 hourly candles)', () => {
  it('stays under the target and far under the hard cap, and the measured numbers are reported', async () => {
    const { result, store } = await runJup(figureDraft);
    const after = JSON.stringify(result).length;
    const before = JSON.stringify({ ...result, evidence: store.toJSON() }).length;
    expect(before).toBeGreaterThan(RESULT_TARGET_BYTES); // the fixture really is a busy token
    expect(after).toBeLessThanOrEqual(RESULT_TARGET_BYTES);
    expect(after).toBeLessThanOrEqual(RESULT_CAP_BYTES);
  });

  it('every figure of the verified report resolves to the same number on the cached evidence, and the UI fields are there', async () => {
    const { result, store } = await runJup(figureDraft);
    const cached = new EvidenceStore();
    const ids = new Map(result.evidence.map((e) => [e.id, cached.add(e.source, e.label, e.value)]));
    const figures = [...result.report!.keyPoints, ...result.report!.findings].flatMap((c) => c.figures);
    expect(figures.length).toBe(9);
    for (const f of figures) expect(cached.resolveNumber(ids.get(f.evidence)!, f.path)).toBe(store.resolveNumber(f.evidence, f.path));
    const trades = result.evidence.find((e) => e.source === 'coingecko:pool_trades' && e.label.startsWith('Trades of top pool '))!;
    const sell = (trades.value as { items: Record<string, unknown>[] }).items.find((i) => i.kind === 'sell')!;
    expect(Object.keys(sell).sort()).toEqual(['kind', 't', 'volumeUsd', 'wallet']);
    const ohlcv = result.evidence.find((e) => e.source === 'coingecko:pool_ohlcv' && e.label.startsWith('Hourly OHLCV of top pool '))!;
    const v = ohlcv.value as { items: Record<string, unknown>[]; omitted: number };
    expect(Object.keys(v.items[0]).sort()).toEqual(['close', 'high', 'low', 'open', 't', 'volumeUsd']);
    expect(v.items.length + v.omitted).toBe(1000);
  });
});
