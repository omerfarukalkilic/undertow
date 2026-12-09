import 'server-only';
import { cg } from '@/lib/coingecko/client';
import { ConfigError, configProblems } from '@/lib/env';
import type { Pool } from '@/lib/coingecko/schemas';
import { QUOTE_MINTS } from '@/lib/search';
import { TOKEN_IMAGE_HOSTS } from '@/lib/security-headers';
import { getKV, type KV } from '@/lib/store/kv';

/*
 * The Markets list: Solana's trending and newest pools from CoinGecko, one row per token (its first, highest-ranked
 * pool). Quote tokens (SOL, USDC, USDT) are never rows. Cached briefly in KV so page views do not each cost API calls.
 */

export type MarketKind = 'trending' | 'new';
export const MARKET_KINDS: readonly MarketKind[] = ['trending', 'new'];

export interface MarketRow {
  mint: string;
  name: string | null;
  symbol: string | null;
  /** https URL on one of CoinGecko's image hosts, else null (the UI shows initials) */
  imageUrl: string | null;
  pool: string;
  priceUsd: number | null;
  change24h: number | null;
  volume24h: number | null;
  liquidityUsd: number;
  poolCreatedAt: string | null;
  buys24h: number | null;
  sells24h: number | null;
}
export interface MarketList {
  kind: MarketKind;
  rows: MarketRow[];
  fetchedAt: string;
}

const LIST_TTL_SEC = 60;
const MAX_TEXT = 64;
const ID_PREFIX = 'solana_';
const cap = (s: string | null | undefined) => (s ? s.slice(0, MAX_TEXT) : null);
const HOSTS: ReadonlySet<string> = new Set(TOKEN_IMAGE_HOSTS);

/** Third-party URL: kept only when it is https on an allowed host (the CSP allows exactly these). */
export function safeImageUrl(u: string | null | undefined): string | null {
  if (!u || u.length > 500) return null;
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && HOSTS.has(url.host) && !url.username && !url.password ? url.href : null;
  } catch {
    return null; // relative ("missing.png") or malformed
  }
}

/** Rows in the API's order, one per base token; pools whose base is a quote token or not a Solana token are skipped. */
export function toRows(pools: Pool[]): MarketRow[] {
  const rows = new Map<string, MarketRow>();
  for (const p of pools) {
    if (!p.baseTokenId?.startsWith(ID_PREFIX)) continue;
    const mint = p.baseTokenId.slice(ID_PREFIX.length);
    if (!mint || QUOTE_MINTS.has(mint) || rows.has(mint)) continue;
    const parsed = p.name.split(' / ')[0]?.trim() || null;
    rows.set(mint, {
      mint,
      name: cap(p.baseToken?.name ?? parsed),
      symbol: cap(p.baseToken?.symbol ?? parsed),
      imageUrl: safeImageUrl(p.baseToken?.imageUrl),
      pool: p.address,
      priceUsd: p.basePriceUsd ?? null,
      change24h: p.priceChange?.h24 ?? null,
      volume24h: p.volumeUsd?.h24 ?? null,
      liquidityUsd: p.reserveUsd,
      poolCreatedAt: p.poolCreatedAt,
      buys24h: p.tx24h?.buys ?? null,
      sells24h: p.tx24h?.sells ?? null,
    });
  }
  return [...rows.values()];
}

export async function marketList(kind: MarketKind, kv: KV = getKV(), now: () => number = Date.now): Promise<MarketList> {
  const key = `markets:${kind}`;
  const hit = await kv.get<MarketList>(key).catch(() => null);
  if (hit) return hit;
  const pools = kind === 'trending' ? await cg.trendingPools() : await cg.newPools();
  const list: MarketList = { kind, rows: toRows(pools), fetchedAt: new Date(now()).toISOString() };
  await kv.set(key, list, { ttlSec: LIST_TTL_SEC }).catch(() => {});
  return list;
}

export type MarketListResult = { ok: true; list: MarketList } | { ok: false; reason: 'misconfigured' | 'unavailable' };
const loggedConfig = new Set<string>();

/**
 * The list for the Markets page, with why it is missing when it is: a missing setting (e.g. Upstash) is not
 * CoinGecko failing, and the page must not say it is. Logs variable names only, once per set, never values.
 */
export async function loadMarketList(
  kind: MarketKind,
  deps: { problems?: () => string[]; load?: () => Promise<MarketList> } = {},
): Promise<MarketListResult> {
  const misconfigured = (names: string[]): MarketListResult => {
    const key = names.join(', ');
    if (!loggedConfig.has(key)) {
      loggedConfig.add(key);
      console.error(`[config] markets: missing or invalid environment variables: ${key}`);
    }
    return { ok: false, reason: 'misconfigured' };
  };
  const names = (deps.problems ?? (() => configProblems('public')))();
  if (names.length) return misconfigured(names);
  try {
    return { ok: true, list: await (deps.load ?? (() => marketList(kind)))() };
  } catch (e) {
    if (e instanceof ConfigError) return misconfigured(e.names);
    return { ok: false, reason: 'unavailable' };
  }
}
