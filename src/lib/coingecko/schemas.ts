import { z } from 'zod';

// All timestamps (`t`) in parsed output are epoch MILLISECONDS (Candle, Trade, HolderPoint).
// Field names come from docs/probe-results.md. CoinGecko sends numbers as strings, hence coerce.
// `.nullable()` is applied after coerce so a JSON null stays null instead of becoming 0.
const num = z.coerce.number();
const numOrNull = z.coerce.number().nullable().optional().transform((v) => v ?? null);
const strOrNull = z.string().nullable().optional().transform((v) => v ?? null);
const meta = z.object({ next_cursor: z.string().nullable().optional() }).optional();

const periods = z.object({ m5: numOrNull, m15: numOrNull, m30: numOrNull, h1: numOrNull, h6: numOrNull, h24: numOrNull });

const tokenRef = z.object({ data: z.object({ id: z.string() }) });

const poolAttrs = z.object({
  address: z.string(),
  name: z.string(),
  pool_created_at: strOrNull,
  reserve_in_usd: num,
  base_token_price_usd: numOrNull,
  fdv_usd: numOrNull,
  market_cap_usd: numOrNull,
  price_change_percentage: periods.optional(),
  volume_usd: periods.optional(),
  transactions: z
    .object({
      h24: z.object({ buys: num, sells: num, buyers: num, sellers: num, unique_traders: num.optional() }).optional(),
    })
    .optional(),
});

const poolItem = z
  .object({
    attributes: poolAttrs,
    relationships: z
      .object({ base_token: tokenRef.optional(), quote_token: tokenRef.optional(), dex: tokenRef.optional() })
      .optional(),
  })
  .transform((p) => ({
    address: p.attributes.address,
    name: p.attributes.name,
    poolCreatedAt: p.attributes.pool_created_at,
    reserveUsd: p.attributes.reserve_in_usd,
    fdvUsd: p.attributes.fdv_usd,
    marketCapUsd: p.attributes.market_cap_usd,
    priceChange: p.attributes.price_change_percentage ?? null,
    volumeUsd: p.attributes.volume_usd ?? null,
    tx24h: p.attributes.transactions?.h24 ?? null,
    baseTokenId: p.relationships?.base_token?.data.id ?? null,
    quoteTokenId: p.relationships?.quote_token?.data.id ?? null,
    dexId: p.relationships?.dex?.data.id ?? null,
    // optional so stored snapshots and fixtures from before it stay valid Pools
    ...(p.attributes.base_token_price_usd !== null ? { basePriceUsd: p.attributes.base_token_price_usd } : {}),
  }));

// `included` (search with include=base_token) carries token attributes; absent on other endpoints.
const includedToken = z.object({
  id: z.string(),
  attributes: z.object({ name: strOrNull, symbol: strOrNull, image_url: strOrNull }).loose(),
});

export const poolsResponse = z
  .object({ data: z.array(poolItem), included: z.array(z.unknown()).optional() })
  .transform((r) => {
    const tokens = new Map<string, { name: string | null; symbol: string | null; imageUrl?: string | null }>();
    for (const inc of r.included ?? []) {
      const t = includedToken.safeParse(inc);
      if (!t.success) continue;
      const { name, symbol, image_url } = t.data.attributes;
      tokens.set(t.data.id, image_url ? { name, symbol, imageUrl: image_url } : { name, symbol });
    }
    return r.data.map((p): (typeof r.data)[number] & { baseToken?: { name: string | null; symbol: string | null; imageUrl?: string | null } } => {
      const baseToken = p.baseTokenId ? tokens.get(p.baseTokenId) : undefined;
      return baseToken ? { ...p, baseToken } : p;
    });
  });
export type Pool = z.infer<typeof poolsResponse>[number];

export const infoResponse = z
  .object({
    data: z.object({
      attributes: z.object({
        address: z.string(),
        name: strOrNull,
        symbol: strOrNull,
        decimals: z.number().nullable().optional(),
        description: strOrNull,
        websites: z.array(z.string()).optional(),
        coingecko_coin_id: strOrNull,
        gt_score: numOrNull,
        gt_verified: z.boolean().nullable().optional(),
        mint_authority: strOrNull,
        freeze_authority: strOrNull,
        is_honeypot: strOrNull,
        developer_address: strOrNull,
        developer_holding_percentage: numOrNull,
        categories: z.array(z.string()).optional(),
        holders: z
          .object({
            count: z.number().nullable().optional(),
            distribution_percentage: z
              .object({ top_10: numOrNull, '11_20': numOrNull, '21_40': numOrNull, rest: numOrNull })
              // null for brand-new tokens (seen on new_pools listings): must not throw away the whole info record
              .nullable()
              .optional(),
            last_updated: strOrNull,
          })
          .nullable()
          .optional(),
        launchpad_details: z
          .object({
            graduation_percentage: z.number().nullable().optional(),
            completed: z.boolean().nullable().optional(),
            completed_at: strOrNull,
            migrated_destination_pool_address: strOrNull,
          })
          .nullable()
          .optional(),
      }),
    }),
  })
  .transform(({ data: { attributes: a } }) => ({
    address: a.address,
    name: a.name,
    symbol: a.symbol,
    decimals: a.decimals ?? null,
    description: a.description, // untrusted text
    websites: a.websites ?? [],
    coingeckoCoinId: a.coingecko_coin_id,
    gtScore: a.gt_score,
    gtVerified: a.gt_verified ?? null,
    mintAuthority: a.mint_authority, // "no" | "yes" | null (only "no" observed)
    freezeAuthority: a.freeze_authority,
    isHoneypot: a.is_honeypot, // "unknown" in all probes; no signal
    developerAddress: a.developer_address,
    developerHoldingPercent: a.developer_holding_percentage,
    categories: a.categories ?? [],
    holders: a.holders
      ? {
          count: a.holders.count ?? null,
          distribution: {
            top10: a.holders.distribution_percentage?.top_10 ?? null,
            top11to20: a.holders.distribution_percentage?.['11_20'] ?? null,
            top21to40: a.holders.distribution_percentage?.['21_40'] ?? null,
            rest: a.holders.distribution_percentage?.rest ?? null,
          },
          lastUpdated: a.holders.last_updated,
        }
      : null,
    launchpadDetails: a.launchpad_details
      ? {
          graduationPercentage: a.launchpad_details.graduation_percentage ?? null,
          completed: a.launchpad_details.completed ?? null,
          completedAt: a.launchpad_details.completed_at,
          migratedPoolAddress: a.launchpad_details.migrated_destination_pool_address,
        }
      : null,
  }));
export type TokenInfo = z.infer<typeof infoResponse>;

// PnL fields are optional: only populated with include_pnl_details=true (null = no data)
interface HolderRow {
  rank: number;
  address: string;
  label: string | null;
  amount: number;
  percentage: number;
  value: number | null;
  averageBuyPriceUsd?: number | null;
  totalBuyCount?: number | null;
  totalSellCount?: number | null;
  realizedPnlUsd?: number | null;
  unrealizedPnlUsd?: number | null;
}

export const topHoldersResponse = z
  .object({
    data: z.object({
      attributes: z.object({
        last_updated_at: strOrNull,
        holders: z.array(
          z.object({
            rank: z.number(),
            address: z.string(),
            label: strOrNull,
            amount: num,
            percentage: num,
            value: numOrNull,
            // only present with include_pnl_details=true (Beta, often null)
            average_buy_price_usd: numOrNull,
            total_buy_count: numOrNull,
            total_sell_count: numOrNull,
            realized_pnl_usd: numOrNull,
            unrealized_pnl_usd: numOrNull,
          }),
        ),
      }),
    }),
  })
  .transform((r) =>
    r.data.attributes.holders.map(({ average_buy_price_usd, total_buy_count, total_sell_count, realized_pnl_usd, unrealized_pnl_usd, ...h }): HolderRow => ({
      ...h,
      averageBuyPriceUsd: average_buy_price_usd,
      totalBuyCount: total_buy_count,
      totalSellCount: total_sell_count,
      realizedPnlUsd: realized_pnl_usd,
      unrealizedPnlUsd: unrealized_pnl_usd,
    })),
  ); // percentage is a percent (24.776 = 24.776%)
export type TopHolder = z.infer<typeof topHoldersResponse>[number];

export const holdersChartResponse = z
  .object({
    data: z.object({ attributes: z.object({ token_holders_list: z.array(z.tuple([z.string(), z.number()])) }) }),
  })
  .transform((r) => r.data.attributes.token_holders_list.map(([iso, count]) => ({ t: Date.parse(iso), count })));
export type HolderPoint = z.infer<typeof holdersChartResponse>[number];

export const ohlcvResponse = z
  .object({
    data: z.object({ attributes: z.object({ ohlcv_list: z.array(z.tuple([z.number(), num, num, num, num, num])) }) }),
  })
  .transform((r) =>
    // API sends unix seconds; normalized to ms. List is newest first.
    r.data.attributes.ohlcv_list.map(([t, open, high, low, close, volumeUsd]) => ({ t: t * 1000, open, high, low, close, volumeUsd })),
  );
export type Candle = z.infer<typeof ohlcvResponse>[number];

// Trades. Wallet-trades shape is unverified (empty fixture), so attributes passthrough.
const tradeAttrs = z
  .object({
    block_timestamp: z.string(),
    tx_hash: z.string(),
    tx_from_address: z.string(),
    kind: z.string(),
    from_token_address: z.string(),
    to_token_address: z.string(),
    from_token_amount: num,
    to_token_amount: num,
    price_from_in_usd: numOrNull,
    price_to_in_usd: numOrNull,
    volume_in_usd: numOrNull,
    is_anomalous: z.boolean().optional(),
    pool_address: z.string().optional(),
    pool_dex: z.string().optional(),
  })
  .loose();

const tradeItem = z.object({ attributes: tradeAttrs }).transform(({ attributes: a }) => ({
  t: Date.parse(a.block_timestamp), // ms
  txHash: a.tx_hash,
  wallet: a.tx_from_address,
  // API label, from the pool's BASE token (sell = base sent, e.g. JUP -> WSOL); orient.ts re-reads it from the mint
  kind: a.kind,
  fromToken: a.from_token_address,
  toToken: a.to_token_address,
  fromAmount: a.from_token_amount,
  toAmount: a.to_token_amount,
  priceFromUsd: a.price_from_in_usd,
  priceToUsd: a.price_to_in_usd,
  volumeUsd: a.volume_in_usd,
  isAnomalous: a.is_anomalous ?? false,
  poolAddress: a.pool_address ?? null,
  poolDex: a.pool_dex ?? null,
}));
export type Trade = z.infer<typeof tradeItem>;

export const tradesPage = z
  .object({ data: z.array(tradeItem), meta })
  .transform((r) => ({ trades: r.data, nextCursor: r.meta?.next_cursor ?? null }));

// One token (/tokens/{address}): the header of the token page before any analysis.
export const tokenSummaryResponse = z
  .object({
    data: z.object({
      attributes: z
        .object({
          address: z.string(),
          name: strOrNull,
          symbol: strOrNull,
          image_url: strOrNull,
          price_usd: numOrNull,
          fdv_usd: numOrNull,
          market_cap_usd: numOrNull,
          total_reserve_in_usd: numOrNull,
          volume_usd: z.object({ h24: numOrNull }).partial().nullable().optional(),
        })
        .loose(),
    }),
  })
  .transform(({ data: { attributes: a } }) => ({
    address: a.address,
    name: a.name,
    symbol: a.symbol,
    imageUrl: a.image_url,
    priceUsd: a.price_usd,
    fdvUsd: a.fdv_usd,
    marketCapUsd: a.market_cap_usd,
    totalReserveUsd: a.total_reserve_in_usd,
    volume24hUsd: a.volume_usd?.h24 ?? null,
  }));
export type TokenHeader = z.infer<typeof tokenSummaryResponse>;

export const tokensMultiResponse = z
  .object({
    data: z.array(
      z.object({
        attributes: z
          .object({
            address: z.string(),
            name: strOrNull,
            symbol: strOrNull,
            price_usd: numOrNull,
            fdv_usd: numOrNull,
            market_cap_usd: numOrNull,
            total_reserve_in_usd: numOrNull,
          })
          .loose(),
      }),
    ),
  })
  .transform((r) =>
    r.data.map(({ attributes: a }) => ({
      address: a.address,
      name: a.name,
      symbol: a.symbol,
      priceUsd: a.price_usd,
      fdvUsd: a.fdv_usd,
      marketCapUsd: a.market_cap_usd,
      totalReserveUsd: a.total_reserve_in_usd,
    })),
  );
export type TokenSummary = z.infer<typeof tokensMultiResponse>[number];

// Pool details (`include_volume_breakdown`, `include_composition`). Shape modeled on the docs, not
// recorded for Solana (fixture pool.details.json is handcrafted), so every field is optional/nullable.
export const poolDetailsResponse = z
  .object({
    data: z.object({
      attributes: z
        .object({
          address: z.string().optional(),
          buy_volume_usd: periods.nullable().optional(),
          sell_volume_usd: periods.nullable().optional(),
          net_buy_volume_usd: periods.nullable().optional(),
          locked_liquidity_percentage: numOrNull,
          base_token_liquidity_usd: numOrNull,
          quote_token_liquidity_usd: numOrNull,
        })
        .loose(),
    }),
  })
  .transform(({ data: { attributes: a } }) => ({
    buyVolumeUsd: a.buy_volume_usd ?? null,
    sellVolumeUsd: a.sell_volume_usd ?? null,
    netBuyVolumeUsd: a.net_buy_volume_usd ?? null,
    lockedLiquidityPct: a.locked_liquidity_percentage, // percent (99.82 = 99.82%); null = unknown, updated daily
    baseTokenLiquidityUsd: a.base_token_liquidity_usd,
    quoteTokenLiquidityUsd: a.quote_token_liquidity_usd,
  }));
export type PoolDetails = z.infer<typeof poolDetailsResponse>;
