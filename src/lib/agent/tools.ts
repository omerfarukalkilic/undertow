import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { cg } from '@/lib/coingecko/client';
import { mintSide, orientPoolDetails, orientTrade } from '@/lib/coingecko/orient';
import type { Trade } from '@/lib/coingecko/schemas';
import type { TokenSnapshot } from '@/lib/collect';
import type { EvidenceStore } from '@/lib/evidence';
import { UpstreamError } from '@/lib/http';
import { escapeUntrusted } from './prompt';
import { reportDraftSchema } from './report-schema';

export const MAX_TOOL_OUTPUT = 8000;
export const SUBMIT_REPORT_HANDLED = 'SUBMIT_REPORT_HANDLED_BY_LOOP';
const TRUNCATED = '…[truncated]';
const OPEN = '<untrusted_data>\n';
const CLOSE = '\n</untrusted_data>';

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const WALLET_KEYS = new Set(['wallet', 'address', 'developerAddress', 'tx_from_address']);

export interface ToolCtx {
  mint: string;
  store: EvidenceStore;
  snapshot: TokenSnapshot;
}

const pool = z.string().min(1).max(64);
const inputs = {
  get_trades: z.object({ pool }),
  get_ohlcv: z.object({
    pool,
    timeframe: z.enum(['minute', 'hour', 'day']),
    limit: z.number().int().min(1).max(48).default(48),
  }),
  get_top_holders: z.object({}),
  get_holders_history: z.object({ days: z.number().int().min(1).max(30).default(7) }),
  get_pool_details: z.object({ pool }),
  get_wallet_activity: z.object({ wallet: z.string().min(1).max(64) }),
  submit_report: reportDraftSchema,
};
type ToolName = keyof typeof inputs;

export function inputSchema(schema: z.ZodType): Anthropic.Tool['input_schema'] {
  const js = z.toJSONSchema(schema, {
    io: 'input',
    unrepresentable: 'any',
    override: (ctx) => {
      // evidence ids are z.custom (not representable): describe them as strings
      if (ctx.zodSchema._zod.def.type === 'custom') Object.assign(ctx.jsonSchema, { type: 'string', pattern: '^E[1-9][0-9]*$' });
    },
  }) as Record<string, unknown>;
  delete js.$schema;
  return js as Anthropic.Tool['input_schema'];
}

const desc: Record<ToolName, string> = {
  get_trades: 'Trades of one pool: up to 2 pages of the last day; returns the largest trades plus the most recent (time ascending), with wallet, buy/sell kind, USD volume and the covered from/to window. Use to find large sells or repeated sells.',
  get_ohlcv: 'OHLCV candles of one pool (timeframe minute, hour or day; limit up to 48, newest first). Use to check price moves and volume spikes.',
  get_top_holders: 'Top holders of the token with share of supply (percent) and PnL details when available (realized/unrealized PnL, buy/sell counts).',
  get_holders_history: 'Holder count history for the token (days up to 30). Use to check holder exits or spikes.',
  get_pool_details: 'Details of one pool: buy/sell volume breakdown and locked liquidity percentage.',
  get_wallet_activity:
    'Recent trades (last 7 days) of one wallet across ALL tokens, summarized per token. Use to check whether a wallet that sold heavily also dumped other tokens. Only wallets already seen in evidence are allowed.',
  submit_report: 'Deliver the final risk report. Call exactly once when done. The report is checked by a verifier.',
};

export const agentTools: Anthropic.Tool[] = (Object.keys(inputs) as ToolName[]).map((name) => ({
  name,
  description: desc[name],
  input_schema: inputSchema(inputs[name]),
}));

/** The data tools alone (no submit_report): the Q&A agent adds its own submit tool. */
export const dataTools: Anthropic.Tool[] = agentTools.filter((t) => t.name !== 'submit_report');

export function formatIssues(err: z.ZodError): string {
  const parts = err.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
  return `INVALID_INPUT: ${parts.join('; ')}`.slice(0, 500);
}

function collectWallets(v: unknown, out: Set<string>, depth = 0): void {
  if (depth > 6 || v === null || typeof v !== 'object') return;
  for (const [k, x] of Object.entries(v)) {
    if (typeof x === 'string') {
      if (WALLET_KEYS.has(k) && BASE58.test(x)) out.add(x);
    } else collectWallets(x, out, depth + 1);
  }
}

function walletAllowlist(ctx: ToolCtx): Set<string> {
  const out = new Set<string>();
  const s = ctx.snapshot;
  collectWallets(s.topHolders?.items, out);
  collectWallets(s.trades?.items, out);
  collectWallets(s.devTrades?.items, out);
  if (s.developer?.address && BASE58.test(s.developer.address)) out.add(s.developer.address);
  for (const ev of ctx.store.list()) collectWallets(ev.value, out);
  return out;
}

const iso = (t: number) => (Number.isFinite(t) ? new Date(t).toISOString() : null);

function evenSample<T>(xs: T[], max: number): T[] {
  if (xs.length <= max) return xs;
  const step = (xs.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => xs[Math.round(i * step)]);
}

function summarizeWallet(wallet: string, trades: Trade[]) {
  // one row per token mint ('mint', not 'token': a JSON key named token next to a long base58 value reads as a leaked
  // credential to secret scanners, which would block archived reports from being committed)
  const by = new Map<string, { mint: string; buys: number; sells: number; buyUsd: number; sellUsd: number }>();
  for (const t of trades) {
    const sell = t.kind === 'sell';
    const mint = sell ? t.fromToken : t.toToken;
    const row = by.get(mint) ?? { mint, buys: 0, sells: 0, buyUsd: 0, sellUsd: 0 };
    if (sell) {
      row.sells += 1;
      row.sellUsd += t.volumeUsd ?? 0;
    } else {
      row.buys += 1;
      row.buyUsd += t.volumeUsd ?? 0;
    }
    by.set(mint, row);
  }
  const items = [...by.values()]
    .map((r) => ({ ...r, buyUsd: Math.round(r.buyUsd), sellUsd: Math.round(r.sellUsd) }))
    .sort((a, b) => b.buyUsd + b.sellUsd - (a.buyUsd + a.sellUsd))
    .slice(0, 20);
  return { wallet, tradeCount: trades.length, tokenCount: by.size, items };
}

interface Fetched {
  source: string;
  label: string;
  value: unknown;
}

async function fetchTool(name: ToolName, input: never, ctx: ToolCtx): Promise<Fetched> {
  const m = ctx.mint;
  switch (name) {
    case 'get_trades': {
      const { pool: p } = input as z.infer<typeof inputs.get_trades>;
      const trades = (await cg.poolTrades(p, { tradingPeriod: '1d', maxPages: 2, token: m })).map((t) => orientTrade(t, m));
      // newest-first API list: keep the 40 largest by volume plus the 10 newest, then order by time ascending
      const big = [...trades].sort((a, b) => (b.volumeUsd ?? 0) - (a.volumeUsd ?? 0)).slice(0, 40);
      const keep = new Set([...big, ...trades.slice(0, 10)]);
      const items = trades
        .filter((t) => keep.has(t))
        .sort((a, b) => a.t - b.t)
        .map((t) => ({ t: t.t, at: iso(t.t), wallet: t.wallet, kind: t.kind, volumeUsd: t.volumeUsd }));
      const ts = trades.map((t) => t.t);
      const from = ts.length ? iso(Math.min(...ts)) : null;
      const to = ts.length ? iso(Math.max(...ts)) : null;
      return { source: 'coingecko:pool_trades', label: `Trades pool ${p}`, value: { fetched: trades.length, from, to, items } };
    }
    case 'get_ohlcv': {
      const { pool: p, timeframe, limit } = input as z.infer<typeof inputs.get_ohlcv>;
      const c = await cg.poolOhlcv(p, timeframe, limit, m);
      const items = c.slice(0, 48).map((x) => ({ t: x.t, at: iso(x.t), open: x.open, high: x.high, low: x.low, close: x.close, volumeUsd: x.volumeUsd }));
      return { source: 'coingecko:pool_ohlcv', label: `OHLCV ${timeframe} pool ${p}`, value: { total: c.length, items } };
    }
    case 'get_top_holders': {
      const h = await cg.topHolders(m, { pnl: true });
      const items = h.map((x) => ({
        rank: x.rank,
        address: x.address,
        percentage: x.percentage,
        realizedPnlUsd: x.realizedPnlUsd,
        totalBuyCount: x.totalBuyCount,
        totalSellCount: x.totalSellCount,
      }));
      return { source: 'coingecko:top_holders', label: `Top holders with PnL ${m}`, value: { items } };
    }
    case 'get_holders_history': {
      const { days } = input as z.infer<typeof inputs.get_holders_history>;
      const pts = await cg.holdersChart(m, days <= 7 ? '7' : '30');
      const items = evenSample(pts, 48).map((x) => ({ t: x.t, at: iso(x.t), count: x.count }));
      return { source: 'coingecko:holders_chart', label: `Holders history ${days <= 7 ? 7 : 30}d ${m}`, value: { total: pts.length, items } };
    }
    case 'get_pool_details': {
      const { pool: p } = input as z.infer<typeof inputs.get_pool_details>;
      const known = ctx.snapshot.pools.find((x) => x.address === p);
      const d = await cg.poolDetails(p);
      return { source: 'coingecko:pool_details', label: `Pool details ${p}`, value: orientPoolDetails(d, known ? mintSide(known, m) : null) };
    }
    case 'get_wallet_activity': {
      const { wallet } = input as z.infer<typeof inputs.get_wallet_activity>;
      const trades = await cg.walletTrades(wallet, { maxPages: 1 }); // no token filter on purpose: we want its OTHER tokens
      return { source: 'coingecko:wallet_trades', label: `Wallet activity ${wallet}`, value: summarizeWallet(wallet, trades) };
    }
    default:
      throw new Error('unreachable');
  }
}

function wrap(evidence: string, data: unknown): string {
  const body = escapeUntrusted(JSON.stringify({ evidence, data }));
  const budget = MAX_TOOL_OUTPUT - OPEN.length - CLOSE.length;
  let text = body;
  if (body.length > budget) {
    let cut = body.slice(0, budget - TRUNCATED.length);
    cut = cut.replace(/&[a-z]*$/, ''); // no partial &amp; / &lt; / &gt;
    if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1); // no split surrogate pair
    text = cut + TRUNCATED;
  }
  return OPEN + text + CLOSE;
}

export async function runTool(name: string, input: unknown, ctx: ToolCtx): Promise<string> {
  if (!Object.hasOwn(inputs, name)) return 'UNKNOWN_TOOL';
  const tool = name as ToolName;
  const parsed = inputs[tool].safeParse(input ?? {});
  if (!parsed.success) return formatIssues(parsed.error);
  if (tool === 'submit_report') return SUBMIT_REPORT_HANDLED;

  const data = parsed.data as Record<string, unknown>;
  if (typeof data.pool === 'string' && !ctx.snapshot.pools.some((p) => p.address === data.pool)) return 'UNKNOWN_POOL';
  if (typeof data.wallet === 'string' && !(BASE58.test(data.wallet) && walletAllowlist(ctx).has(data.wallet))) return 'UNKNOWN_WALLET';

  try {
    const f = await fetchTool(tool, data as never, ctx);
    const id = ctx.store.add(f.source, f.label, f.value);
    return wrap(id, f.value);
  } catch (err) {
    if (err instanceof UpstreamError) return `UPSTREAM_ERROR: ${err.kind}`;
    console.error('[runTool]', name, err);
    return 'UPSTREAM_ERROR: unknown';
  }
}
