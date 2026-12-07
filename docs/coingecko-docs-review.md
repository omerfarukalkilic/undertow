# CoinGecko API docs review (for the Solana token risk agent)

Reviewed 2026-12-06 from https://docs.coingecko.com/ via the docs MCP (markdown of each page; `/reference/<slug>`, `/docs/<slug>`, `/changelog`, `/websocket/*`, `/ai-integration/*`) plus three external pages the docs link to (attribution guide, GT Score and GT Verified support articles, pricing page). No API calls were made. Read-only.

Conventions: base URL for paid is `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key` (https://docs.coingecko.com/reference/authentication). `N = /onchain/networks/solana`. "Analyst+" = Analyst, Lite, Pro, Enterprise (the docs' PlanBadge). "Beta" = the page itself says beta. "UNVERIFIED" = I could not confirm it from the docs.

What our probe already established (docs/probe-results.md) is not repeated, except where the docs correct or extend it (section 0).

---

## 0. Corrections and extensions to docs/probe-results.md

1. **Hourly OHLCV is not limited to ~44 days.** `limit` max is 1000 per call, but each call covers a max 6-month range and `before_timestamp` pages further back. Analyst+ history: "September 2021 to present (depending on pool tracking start)". To page back without repeating a candle set `before_timestamp = oldest_timestamp - 1`. Source: https://docs.coingecko.com/reference/pool-ohlcv-contract-address
2. **Sub-hour OHLCV exists**: `timeframe` in `day|hour|minute|second`; `aggregate` day=1, hour=1/4/12, minute=1/5/15, second=1/15/30. Second-level is Analyst+ only (changelog 2025-08-05). Useful for minute-level dump/drain reconstruction around an event. Same page.
3. **Token-level OHLCV exists** (`N/tokens/{mint}/ohlcv/{timeframe}`, Analyst+) but it silently picks the single most liquid pool. For a risk timeline use pool OHLCV per pool. https://docs.coingecko.com/reference/token-ohlcv-token-address
4. **`include_empty_intervals=true`** fills gaps with OHLC = previous close and volume 0 (a flat zero-volume run is itself a "dead pool" signal).
5. **`holders_chart` granularity (documented)**: `days=7` = all data points, `30` = daily, `max` = weekly. Matches probe. Beta. https://docs.coingecko.com/reference/token-holders-chart-token-address
6. **`is_honeypot` is "unknown" on Solana by design**: Megafilter docs say the `no_honeypot` check (GoPlus and De.Fi Scanner) is "Not supported for Solana". So treat `is_honeypot` as no-signal for Solana; do not present it to the user as "not a honeypot". https://docs.coingecko.com/reference/pools-megafilter
7. **Pool `transactions.<window>` fields per docs** are `buys, sells, buyers, sellers` (probe also listed `unique_traders`; not in the docs schema, treat as optional). Windows: `m5, m15, m30, h1, h6, h24`. https://docs.coingecko.com/reference/pool-address
8. **Default pool-trades call** (no Analyst params) is documented as "last 300 trades from the past 24 hours"; the probe saw those 300 covering only 1.7 to 1.9 h on busy pools, i.e. the 300 cap bites first. Use `trading_period` + cursor (Analyst+).
9. **Pool trades vs range defaults**: `/trades` `per_page` default 300 (range 1..300); `/trades/range` `per_page` default 100 (1..300). https://docs.coingecko.com/reference/pool-trades-contract-address-range

---

## 1. Endpoints and fields we did NOT know about (relevant to risk signals)

### 1.1 Pool-level security / liquidity fields

| Need | Where | Exact field/param | Notes |
| --- | --- | --- | --- |
| **LP lock** | `GET N/pools/{pool}` and `GET N/pools/multi/{addresses}` | `data.attributes.locked_liquidity_percentage` (string or null) | "updated daily". NOT present on the top-pools/new/trending list endpoints, only on these two. Solana coverage UNVERIFIED (changelog example is an eth pool). https://docs.coingecko.com/reference/pool-address , https://docs.coingecko.com/reference/pools-addresses |
| **Pool token balances / composition** | same two endpoints | `include_composition=true` adds `base_token_balance`, `base_token_liquidity_usd`, `quote_token_balance`, `quote_token_liquidity_usd` | Lets us see how much of the reserve is the (risky) base token vs SOL/USDC quote. Also on `N/tokens/{mint}` and `tokens/multi` with `include=top_pools&include_composition=true`. |
| **Buy / sell / net-buy volume per window** | same two endpoints | `include_volume_breakdown=true` adds `buy_volume_usd`, `sell_volume_usd`, `net_buy_volume_usd`, each with `m5,m15,m30,h1,h6,h24` | Cheap sell-pressure signal without paging trades. Added 2025-05-29. |
| **Pool fee** | pool endpoint | `pool_fee_percentage`, `pool_name` | |
| **Launchpad / bonding curve state** | pool, token data, token info | `launchpad_details.{graduation_percentage, completed, completed_at, migrated_destination_pool_address}` | Present only for non-graduated or pump-style tokens. Launchpad DEX ids on Solana: `pump-fun`, `meteora-dbc`, `raydium-launchlab`, `boop-fun` (changelog 2025-08-05). `migrated_destination_pool_address` links the bonding-curve pool to the graduated pool (follow it for continuity of the timeline). |
| **Community suspicion** | `include_gt_community_data=true` on top-pools-by-token, top-pools-by-network, new_pools, trending_pools; also in pool-token-info `included` when `include=pool` | `sentiment_vote_positive_percentage`, `sentiment_vote_negative_percentage`, `community_sus_report` (integer) | GeckoTerminal user "suspicious" reports. Untrusted crowd signal, show as such. https://docs.coingecko.com/reference/top-pools-contract-address |
| **Last activity of a dead token** | `N/tokens/{mint}` and tokens/multi with `include_inactive_source=true`; simple price | `last_trade_timestamp` | "Inactive" tokens otherwise return nothing. Docs say simple price expands to pools active within up to 1 year. https://docs.coingecko.com/reference/onchain-simple-price |
| Pool age | pool endpoints | `pool_created_at` | For new-pool filters. |

### 1.2 Token-level security / distribution

Full token info field list in section 3. Points not in our probe table:
- `developer_address`, `developer_holding_percentage` (string or null): creator/deployer wallet and its share of total supply (added in changelog "New Token Info Fields: Developer Address & Holding Percentage"). This is the anchor for a "dev sold" signal (see 1.4).
- `is_nsfw` (boolean): NSFW keyword match on name/symbol (changelog 2026-10-20).
- `gt_category_ids`, `categories`: GeckoTerminal categories (e.g. `pump-fun`), see section 1.5.
- `image`, `banner_image_url`, `websites[]`, `twitter_handle`, `telegram_handle`, `discord_url`, `farcaster_url`, `zora_url`, `description`: all unvetted unless `gt_verified: true` (docs Warning on the token info page). Untrusted text, prompt-injection risk when sending to the LLM.

### 1.3 Holder analytics

- `GET N/tokens/{mint}/top_holders` (Analyst+, **Beta**): params `holders` (integer or `max`, default 10; Solana max 40), **`include_pnl_details=true`** (default false). With PnL details each holder additionally has `average_buy_price_usd`, `total_buy_count`, `total_sell_count`, `unrealized_pnl_usd`, `unrealized_pnl_percentage`, `realized_pnl_usd`, `realized_pnl_percentage`, `explorer_url`. Base fields: `rank, address, label, amount, percentage, value`. Response `data.attributes.last_updated_at`. Cache 60s. https://docs.coingecko.com/reference/top-token-holders-token-address
  - Signal idea: top holders with large `realized_pnl_usd` and `total_sell_count` > 0 = early exiters; top holders with `total_buy_count = 0` / null avg buy price = received by transfer (airdrop/insider/dev split). Null PnL values are common (changelog example shows nulls), so treat null as "no data".
  - `label` is an address label (e.g. exchange/known entity); null for most.
- `holders.distribution_percentage` on Solana is `{top_10, 11_20, 21_40, rest}` and "is based on total supply and includes all wallet types (CEX, treasury, etc.)", so top_10 may include a liquidity vault, CEX or burn address. Other chains use `top_10, 11_30, 31_50, rest`. https://docs.coingecko.com/reference/token-info-contract-address
- Megafilter can pre-screen by `holder_count_min/max`, `top_10_holders_percentage_min/max` (see 1.6).
- GeckoTerminal's GT Score for Solana includes cluster, sniper and bundler percentages (per the support article), but **no API field exposing sniper/bundler/cluster/insider metrics exists in the docs** (searched all docs for sniper|bundl|cluster|insider|lp burn: no hits in reference pages). Only the aggregate `gt_score` / `gt_score_details` carries it indirectly. UNVERIFIED whether `gt_score_details.holders` embeds them.

### 1.4 Wallet endpoints (all Analyst+, all four support Solana since 2026-12-01)

All under the wallet overview https://docs.coingecko.com/reference/onchain-wallets-overview .

| Endpoint | Key params | Notes |
| --- | --- | --- |
| `GET /onchain/wallets/{address}/balances` | `networks` (required), `sort` (`value_usd_desc|value_usd_asc`), `token_type` (`native|non_native`), `value_usd_min`, `reserve_in_usd_min`, `page`, `per_page` (1..100, default 50) | Cache 10s. `price_usd`/`value_usd` are `null` (not omitted) when no price; `balance` may be null, fall back to `balance_raw / 10^decimals`. Per-balance `h24_price_change_percentage`, `total_reserve_in_usd` (token liquidity across all pools), `coingecko_coin_id`. `reserve_in_usd_min` filter = easy "hide illiquid dust". **Totals are scoped to the request** (only requested networks and applied filters). https://docs.coingecko.com/reference/wallet-token-balances |
| `GET /onchain/wallets/{address}/pnl` | `networks`, `sort` (`realized_pnl_usd_desc`, `unrealized_pnl_usd_desc`, `total_buy_usd_desc`, `total_sell_usd_desc`), `page`, `per_page` (1..300, default 100) | Cache 60s. `token_stats[]` per token: `realized_pnl_usd, unrealized_pnl_usd, average_buy_price_usd, average_sell_price_usd, total_buy_count, total_sell_count, total_buy_token_amount, total_sell_token_amount, total_buy_usd, total_sell_usd`. https://docs.coingecko.com/reference/wallet-pnl |
| `GET N/wallets/{address}/trades` | `token` (filter to one mint), `from`+`to` (must be given together, max 30-day window; omit both = last 7 days), `include_anomalous`, `cursor`, `per_page` (1..300, default 100) | Realtime (cacheless). Fields add `pool_address`, `pool_dex`. **`token=` filter lets us pull exactly "what did wallet X do with token Y".** https://docs.coingecko.com/reference/wallet-trades |
| `GET N/wallets/{address}/transfers` | `token`, `from`+`to` (same rules), `direction` (`in|out`), `cursor`, `per_page` (1..300, default 100) | Realtime. Fields: `tx_hash, block_number, block_timestamp, direction, token_address, amount_raw, amount, from_address, to_address, name, symbol, decimals`. **Native SOL transfers not supported yet.** Only SPL transfers, so SOL moved out by a dev is invisible here. https://docs.coingecko.com/reference/wallet-token-transfers |

- **Constraint**: all `networks` in one balances/pnl request must be the same VM family (else 400). Solana-only calls are fine.
- Signal idea: for `developer_address`, call wallet `trades?token=<mint>` and `transfers?token=<mint>&direction=out` to prove "dev moved/sold X tokens at time T" (deterministic evidence for the agent). Same for each top holder.

### 1.5 Categories (GeckoTerminal, not CoinGecko categories)

- `GET /onchain/categories` (Analyst+): 50 per page, `sort` in `h1_volume_percentage_desc, h6_volume_percentage_desc (default), h12_volume_percentage_desc, h24_tx_count_desc, h24_volume_usd_desc, fdv_usd_desc, reserve_in_usd_desc`. https://docs.coingecko.com/reference/categories-list
- `GET /onchain/categories/{category_id}/pools` (Analyst+): `include` in `base_token,quote_token,dex,network`, `sort` includes `pool_created_at_desc` (default), `h24_price_change_percentage_desc`, trending sorts. Example category id `pump-fun`. https://docs.coingecko.com/reference/pools-category
- Token info `categories` / `gt_category_ids` expose membership; could be used to say "pump-fun launch" or peers for comparison.

### 1.6 Megafilter for pools (Analyst+): screening / discovery / peer baselines

`GET /onchain/pools/megafilter`, cache 30s, 20 pools per page. https://docs.coingecko.com/reference/pools-megafilter
- Filters: `networks` (e.g. `solana`), `dexes` (only with a single network), `quote_token_addresses` (max 50), `quote_token_preset=rwa_stock`, `fdv_usd_min/max`, `reserve_in_usd_min/max`, `h24_volume_usd_min/max`, `pool_created_hour_min/max` (pool age in hours), `tx_count_min/max` + `tx_count_duration` (`5m|1h|6h|24h`), `buys_min/max` + `buys_duration`, `sells_min/max` + `sells_duration`, `price_change_percentage_min/max` + `price_change_percentage_duration`, `buy_tax_percentage_min/max`, `sell_tax_percentage_min/max`, `holder_count_min/max`, `top_10_holders_percentage_min/max`, `checks` (`no_honeypot` (not Solana), `good_gt_score` (GT >= 75), `on_coingecko`, `has_social`), `include_unknown_honeypot_tokens`, `include` (`base_token,quote_token,dex,network`), `page`.
- `sort` enum: `m5_trending, h1_trending, h6_trending (default), h24_trending, h24_tx_count_desc/asc, h24_volume_usd_desc/asc, m5/h1/h6/h24_price_change_percentage_asc/desc, fdv_usd_asc/desc, reserve_in_usd_asc/desc, price_asc/desc, pool_created_at_desc`.
- Note: holder filters are removed for 16 networks effective 2026-12-01 (none are Solana).
- Use: "similar tokens" baselines (same FDV and age band), a "recent launches that dumped" scan (`price_change_percentage_max=-70&duration=24h&pool_created_hour_max=72`), and a discovery list for demo.
- Response is the standard pool object plus (when requested) community fields; no security fields beyond what filters can do.

### 1.7 Other onchain list endpoints

- `N/new_pools`: pools created in the past 48 h, 20 per page, page>10 needs Analyst+. https://docs.coingecko.com/reference/latest-pools-network
- `N/trending_pools`: `duration` in `5m|1h|6h|24h`; ranking uses engagement, market activity and "pool security (liquidity, honeypot checks)". https://docs.coingecko.com/reference/trending-pools-network
- `/onchain/pools/trending_search` (Analyst+): `pools` max 10 (default 4). https://docs.coingecko.com/reference/trending-search-pools
- `/onchain/tokens/info_recently_updated`: 100 most recently updated token infos, optional `network`, `include=network`. Good "metadata changed" watcher (note: a token's metadata (socials/website) changing after launch is a soft red flag, not documented as a signal). https://docs.coingecko.com/reference/tokens-info-recent-updated
- `N/pools` (top by network): `sort` `h24_tx_count_desc|h24_volume_usd_desc`.
- `N/tokens/{mint}/pools`: `sort` `h24_volume_usd_liquidity_desc` (default) `|h24_tx_count_desc|h24_volume_usd_desc`, `include_inactive_source`, `include_gt_community_data`, 20 per page, `page` beyond 10 needs Analyst+. https://docs.coingecko.com/reference/top-pools-contract-address

### 1.8 Batch endpoints (save calls)

| Endpoint | Max items | Plan |
| --- | --- | --- |
| `N/pools/multi/{addresses}` | 50 pool addresses | Analyst+ (docs wording) |
| `N/tokens/multi/{addresses}` | 50 contract addresses | Analyst+ |
| `/onchain/simple/networks/{network}/token_price/{addresses}` | 100 (Analyst+), 30 on Demo | `include_market_cap`, `mcap_fdv_fallback`, `include_24hr_vol`, `include_24hr_price_change`, `include_total_reserve_in_usd`, `include_inactive_source`; Paid cache is real-time (0 s). |
| `/onchain/simple/token_price/multi`, `/onchain/tokens/multi` | 50 `network_id:address` pairs | **Enterprise only** (not for us). |

Wallet scan use: balances (1 call) -> `tokens/multi` for all non-dust mints (1 call per 50) -> per-token info. Wallet balances already return `total_reserve_in_usd` per token, so a first-pass "illiquid holding" flag is free.

---

## 2. Endpoint reference for the ones we use

Update/cache frequency is from each page's CacheInfo. Credit cost: **1 credit per successful (HTTP 200) REST call**, failed calls cost no credit but count toward the per-minute rate limit (https://docs.coingecko.com/reference/authentication "Usage Credits"). No per-endpoint credit multipliers are stated anywhere I read. WebSocket: 0.1 credit per response.

| Endpoint | Plan | Cache / update | Pagination / limits | Source |
| --- | --- | --- | --- | --- |
| `GET N/tokens/{mint}` (token data) | all paid, Demo | 10 s paid, 60 s demo | `include=top_pools`, `include_composition`, `include_inactive_source`. Returns the single most liquid pool; `total_reserve_in_usd` is the requested token's reserve across all pools only. Fields: `address,name,symbol,decimals,image_url,total_supply,normalized_total_supply,price_usd,fdv_usd,market_cap_usd,total_reserve_in_usd,volume_usd{..},launchpad_details,last_trade_timestamp`. | https://docs.coingecko.com/reference/token-data-contract-address |
| `GET N/tokens/{mint}/info` | all paid, Demo (holders in Beta) | 60 s | See section 3. | https://docs.coingecko.com/reference/token-info-contract-address |
| `GET N/pools/{pool}/info` | all paid, Demo | 60 s | Same token-info object for base+quote tokens (array); `include=pool` adds `base_token_address, quote_token_address, quote_token_addresses[]` (3+ token pools), sentiment, `community_sus_report`. | https://docs.coingecko.com/reference/pool-token-info-contract-address |
| `GET N/tokens/{mint}/pools` | all | 30 s paid, 60 s demo | 20 per page. | see 1.7 |
| `GET N/pools/{pool}` | all | 10 s paid, 60 s demo | `include=base_token,quote_token,dex`, `include_volume_breakdown`, `include_composition`. | section 1.1 |
| `GET N/tokens/{mint}/top_holders` | **Analyst+, Beta** | 60 s | `holders` int or `max` (Solana max 40), `include_pnl_details`. | section 1.3 |
| `GET N/tokens/{mint}/holders_chart` | **Analyst+, Beta** | 60 s | `days` in `7|30|max`. `token_holders_list` = `[timestamp, count]`. | link in 0 |
| `GET N/tokens/{mint}/top_traders` | **Analyst+, Beta** | 60 s | `traders` int or `max` (max 50, default 10), `sort` (`realized_pnl_usd_desc` default, `unrealized_pnl_usd_desc, total_buy_usd_desc, total_sell_usd_desc, token_balance_desc`), `include_address_label=true` (adds `name`, `label`, `type`). Only tokens created after **2023-09-01**; **stablecoins and wrapped native tokens (wSOL, wETH) not supported**. | https://docs.coingecko.com/reference/top-token-traders-token-address |
| `GET N/pools/{pool}/trades` | all paid (Demo: last 300 / 24 h, no params except `token`, `trade_volume_in_usd_greater_than`, `include_anomalous`) | **real-time (0)** | `trading_period` `1d|7d|30d` (default 1d), `cursor`, `per_page` 1..300 (default 300) need Analyst+. Filters: `trade_volume_in_usd_greater_than` (default 0), `token` (`base|quote|<address>`, inverts), `include_anomalous` (default false). `meta.next_cursor` null on last page; pass it back unchanged. | https://docs.coingecko.com/reference/pool-trades-contract-address |
| `GET N/pools/{pool}/trades/range` | Analyst+ | 60 s | `from`,`to` both required, inclusive, max 30-day window, neither later than server time, ISO `YYYY-MM-DD`/`YYYY-MM-DDTHH:MM` or UNIX ("use ISO for best compatibility"). `per_page` default 100. Best tool for "trades around incident time T". | link in 0 |
| `GET N/tokens/{mint}/trades` and `/trades/range` | Analyst+ | 0 s / 60 s | Across all pools; trade has `pool_address`, `pool_dex`. Same params (no `token`). | https://docs.coingecko.com/reference/token-trades-contract-address |
| `GET N/pools/{pool}/ohlcv/{timeframe}` | all paid (Basic: 6 months; Analyst+: Sep 2021 to present), Demo: no `second` | 10 s paid, 60 s demo | `aggregate`, `before_timestamp`, `limit` (max 1000, default 100), `currency` (`usd|token`), `token` (`base|quote|<address>`), `include_empty_intervals`. Works for pools with 3+ tokens (changelog). | section 0 |
| `GET N/pools/{pool}/liquidity_events` | **Analyst+** | real-time (0) | Only **PumpSwap and Meteora DAMM v2** on Solana (other pools: 400; supported DEX with no events: 200 + empty array). History from May 2026. `kind` (`add|remove`), `volume_in_usd_greater_than` (positive), `cursor` (invalid/expired cursor = 400, restart without it), `per_page` 1..50 (default 20). Amounts always positive, `kind` carries direction. | https://docs.coingecko.com/reference/pool-liquidity-events-contract-address |
| `GET /search?query=` | all | 10 min | `coins[]` (sorted by market cap), also `rwas`, `exchanges`, `categories`, `nfts`. CoinGecko-listed assets only. | https://docs.coingecko.com/reference/search-data |
| `GET /onchain/search/pools?query=&network=` | all | 30 s paid | `query` = pool address, token name, symbol, or contract address; 20 pools per page; page>10 Analyst+. `include`. | https://docs.coingecko.com/reference/search-pools |
| `GET /onchain/networks`, `N/dexes` | all | 60 s | ID maps (`solana`; DEX ids like `orca`, `pump-fun`, `meteora-dbc`, `raydium-launchlab`, `boop-fun`). Network `coingecko_asset_platform_id` maps to CoinGecko `asset_platforms`. | https://docs.coingecko.com/docs/querying-onchain-data |

Trade object fields (from the probe, confirmed by wallet-trades docs): `block_timestamp, block_number, tx_hash, tx_from_address, kind (buy|sell), from_token_address, to_token_address, from_token_amount, to_token_amount, price_from_in_usd, price_to_in_usd, price_from_in_currency_token, price_to_in_currency_token, volume_in_usd, is_anomalous`.

**Anomalous trades** (changelog 2026-10-20): excluded by default. A trade is flagged when it has rounding errors, zero-value swaps, irregular price impact or irregular total USD. Opt in with `include_anomalous=true`; read `is_anomalous`. For manipulation detection consider fetching with anomalous included and excluding them from volume math but listing them separately (wash-trading hint). UNVERIFIED how complete the flag is.

### Coin endpoints (CoinGecko-listed tokens only; enrich, not core)

- `GET /coins/{id}/contract/{contract_address}` with `id=solana` (asset platform id) returns CoinGecko-reviewed metadata, categories, links, market data. Use `coingecko_coin_id` from token info as the bridge to `/coins/{id}`. Cache 30 s. `community_data` and `developer_data` were removed 2026-08-28 (stale before). https://docs.coingecko.com/reference/coins-contract-address
- `GET /coins/markets`: `ids` up to 250, `category`, `order`, `price_change_percentage` (`1h,24h,7d,14d,30d,200d,1y`); paid cache 30 s. https://docs.coingecko.com/reference/coins-markets
- `GET /coins/megafilter` (Analyst+, new 2026-12-01): `asset_platform_id=solana`, `market_cap_usd_min/max`, `volume_usd_min/max`, `fdv_usd_min/max`, `market_cap_fdv_ratio_min/max`, `price_change_percentage_*` + `_duration`, `category`, `exchange_id`; 20 per page, `total` response header. https://docs.coingecko.com/reference/coins-megafilter
- `GET /coins/list?include_platform=true` gives contract addresses per platform (large payload; 5 min paid cache). `GET /coins/categories` for category market data. Not needed for the core loop.
- Verified CoinGecko market cap (not FDV) only exists for CoinGecko-listed tokens: unverified GT tokens return `market_cap_usd = null`, and the GeckoTerminal UI shows FDV in its place (note on every pool/token page). Do not treat a null as zero.

### News and insights (Analyst+)

- `GET /news` (cache 60 s): `coin_id`, `language` (34 languages incl. `tr`), `type` (`all|news|guides`; guides only with `coin_id`), `page` 1..20, `per_page` 1..20 (max 400 articles). Items: `title,url,image,author,posted_at,type,source_name,related_coin_ids`. https://docs.coingecko.com/reference/news
- `GET /insights` (cache 60 s; Analyst+ since 2026-10-06): `coin_id`, `from`, `to` (`YYYY-MM-DD`), same paging. Items: `title, description, related_coin_ids, posted_at`. https://docs.coingecko.com/reference/insights
- Only for coins with a CoinGecko `coin_id`. Memecoins from launchpads usually have none. Could attach "news context" for larger tokens in the timeline. Treat text as untrusted when feeding the LLM.

---

## 3. Token info response: everything under `data.attributes`

Path `GET /onchain/networks/{network}/tokens/{address}/info`, cache 60 s. Page flags **Beta** for `holders`. Pool variant returns an array of the same objects (`data[]`) plus `relationships.pool`. Sources: https://docs.coingecko.com/reference/token-info-contract-address , https://docs.coingecko.com/reference/pool-token-info-contract-address

| Field | Type | Notes |
| --- | --- | --- |
| `address, name, symbol` | string | |
| `decimals` | integer | |
| `image_url`, `image.{thumb,small,large}`, `banner_image_url` | string or null | unvetted unless verified |
| `coingecko_coin_id` | string or null | bridge to `/coins/{id}` |
| `websites[]` | string[] | untrusted |
| `discord_url, farcaster_url, zora_url, telegram_handle, twitter_handle` | string or null | untrusted |
| `description` | string or null | untrusted, prompt-injection vector |
| `gt_score` | number | 0 to 100, see below |
| `gt_score_details.{pool, transaction, creation, info, holders}` | number | sub-scores; units/weights not documented (UNVERIFIED whether each is 0..100 or a weighted contribution) |
| `gt_verified` | boolean | see below |
| `categories[]`, `gt_category_ids[]` | string[] | GeckoTerminal categories |
| `holders.count` | integer | Beta; null for brand-new tokens (probe) |
| `holders.distribution_percentage.{top_10, 11_20, 21_40, rest}` | string percentages | Solana keys; % of total supply, includes CEX/treasury/vault wallets |
| `holders.last_updated` | string | |
| `mint_authority`, `freeze_authority` | string or null | probe saw `"no"`; the "yes"/address form is UNVERIFIED. The 2025-08-05 changelog example shows `null`. Handle `"no"`, `null`, anything else as "present/unknown", do not map null to safe. |
| `is_honeypot` | boolean or `"unknown"` | always unknown on Solana (see section 0) |
| `is_nsfw` | boolean | |
| `developer_address` | string or null | |
| `developer_holding_percentage` | string or null | % of total supply |
| `launchpad_details.{graduation_percentage, completed, completed_at, migrated_destination_pool_address}` | optional object | bonding-curve tokens |

### GT Score (support article, https://support.coingecko.com/hc/en-us/articles/38381394237593-What-is-GT-Score-How-is-GT-Score-calculated)

- "0 to 100 score from GeckoTerminal that summarizes a token's overall health ... a health signal, not a price prediction." Applies to the token **within a specific pool**: "Token A in pool A/B can score differently from token A in pool A/C."
- Bands: 70-100 healthy, 50-70 middle ground/worth a closer look, 0-50 low (thin trading and/or serious rug-risk signals). "A guideline, not a hard rule." Megafilter `good_gt_score` means >= 75.
- Inputs listed (illustrative, not exhaustive): TVL and 24h volume; holder count and unique traders; top-10 %, dev holdings %, and on Solana cluster/sniper/bundler %; honeypot, buy/sell tax, proxy/unverified contract, freeze and mint authority, LP lock; image/website/X/Telegram/banner (a CoinGecko listing credits the full social component).
- Weights and thresholds are deliberately **not published**. Serious flags "drag the whole score down".
- The article says token **age ("creation") "has been removed"** from the score, yet the API still returns `gt_score_details.creation`. Doc and API disagree, so do not interpret `creation` as an age signal (UNVERIFIED what it holds now).
- Caveats from the article: security signals come from third parties (accuracy/freshness vary; "Solana tokens may sometimes lack signals due to sync frequency"); no team/legitimacy check; not a contract audit; sophisticated manipulation can evade it; compare scores only within one chain; missing inputs are excluded rather than counted against the token (so a high score with little data is weak evidence: "a 75 backed by full security checks carries more conviction than a 75 with little security data").
- Implication for us: show `gt_score` as CoinGecko's number with attribution; our own deterministic signals must stand on raw fields, and the agent must never restate GT Score as our own finding.

### GT Verified (https://support.coingecko.com/hc/en-us/articles/54413671274649-What-is-GT-Verified-Badge)

- Means the CoinGecko team checked the token project's **information** (social links accurate, websites accessible and not malicious, logo/banner/categories accurate). "Verifying token information does not constitute an endorsement" and it is **not a rug-pull guarantee**: GeckoTerminal "does not evaluate security indicators such as liquidity locks or bundling". CoinGecko-listed tokens get the badge. Standard review 3 to 5 business days.

---

## 4. Rate limits, errors, caching, retries

Source: https://docs.coingecko.com/docs/errors-and-rate-limits , https://docs.coingecko.com/reference/api-usage , pricing page https://www.coingecko.com/en/api/pricing (external, fetched via summarizer; re-check before relying on numbers).

- **HTTP codes**: 400 invalid request, 401 missing/invalid key, 403 blocked, 408 timeout, 429 rate limit, 500, 503 (check status.coingecko.com), 1020 CDN firewall block.
- **CoinGecko error codes**: `10002` missing API key; `10005` **Plan Restricted** ("Endpoint not available on your plan"); `10010` wrong key type, Pro key must use `pro-api.coingecko.com`; `10011` Demo key must use `api.coingecko.com`; `10014` invalid query parameter (`error_message` names the parameter, e.g. `per_page must be an integer`). CORS error: proxy via backend (we are server-side anyway).
- **Not documented anywhere I read (UNVERIFIED)**: the JSON body shape of error responses (the OpenAPI spec lists only `200` responses), any `429` headers (`Retry-After`, `X-RateLimit-*`: grep found none), and a recommended retry policy. Only the WebSocket page recommends exponential backoff on reconnect. Implement: parse `status` + body generically (log a trimmed body), treat 10005 as "feature unavailable on this plan" (do not retry), treat 429 and 5xx as retryable with exponential backoff and jitter (our own policy), treat 408 as retryable, 400/401/403/10014 as non-retryable.
- **Rate limits** (docs say only "depends on plan"; Demo 100/min). From the pricing page: Demo 100/min, 10k credits/mo; Basic 300/min, 100k; **Analyst 500/min, 500k credits/mo**; Lite 500/min, 2M; Pro 1,000/min, 5M. "All requests count toward your per-minute rate limit including 4xx and 5xx." Keyless is IP-shared.
- **Budgeting**: a single token deep-dive with 1d trade paging can cost about 8+ calls per busy pool (probe), plus info/holders/ohlcv/etc.; at 500 calls/min and 500k credits/month the monthly credit pool is the tighter limit for a public app. Cache aggressively (see cache table above: top_holders/info/holders_chart refresh at most every 60 s, so caching 60 s+ loses nothing; pool and token data refresh every 10 s on paid).
- **`GET /key`** (https://docs.coingecko.com/reference/api-usage; all paid plans): returns `plan, rate_limit_request_per_minute, monthly_call_credit, current_total_monthly_calls, current_remaining_monthly_calls, api_key_rate_limit_request_per_minute, api_key_monthly_call_credit, api_key_current_total_monthly_calls`. Our probe saw plan = `Other` for this key. Use `/key` at startup to read the real limits instead of hard-coding.
- Plan gating: whole endpoints are Analyst+ (marked in the overview), and some params are Analyst+ on otherwise open endpoints (trades `trading_period/cursor/per_page`; paging beyond page 10 on pool lists; wallet endpoints; OHLCV history older than 6 months). Keys on Demo hit these as 10005 (UNVERIFIED which status code accompanies it; docs only list the code).

---

## 5. Demo-key degradation map

Demo base `https://api.coingecko.com/api/v3`, header `x-cg-demo-api-key` (https://docs.coingecko.com/demo/reference/authentication). Demo reference set read from `/demo/reference/*`. 100 calls/min, 10k credits/month (pricing page).

| Capability | Demo | Degrade to |
| --- | --- | --- |
| Token data, token info (incl. `holders.count`, `distribution_percentage`, `gt_score`, authorities, `developer_*`), pool info, pools by token, search pools, new/trending pools, pools multi, tokens multi, simple price (30 addresses) | available (same schema, 60 s cache) | core signal set stays |
| `locked_liquidity_percentage`, `include_volume_breakdown`, `include_composition` | pool page on Demo mentions `locked_liquidity_percentage`, `include_composition` (UNVERIFIED that every param works on Demo) | try, tolerate null |
| Pool trades | last 300 trades / 24 h only, no `trading_period`/cursor/`per_page` | partial-window large-sell detection; label "last N trades only" |
| Pool OHLCV | available, `minute`/`hour`/`day` (no `second`), history limited to past 6 months | fine for 30-day timeline |
| `top_holders`, `holders_chart`, `top_traders`, `liquidity_events`, trades/range, token trades, wallet endpoints, megafilter, token OHLCV, categories, trending_search, news, insights | **not in Demo reference** (Analyst+) | holder-exodus signal unavailable; use `holders.count` snapshot + `distribution_percentage` only; no wallet mode |

Caches: store `holders.count` snapshots ourselves over time if we want a holder-trend on Demo (no history endpoint).

---

## 6. WebSocket and webhooks

- **WebSocket is NOT Analyst-exclusive: available from Basic up** (https://docs.coingecko.com/websocket). Analyst: 10 concurrent sockets, 100 subscriptions per channel per socket, all 5 channels, **0.1 credit per response** from the monthly credits. Basic: 5 sockets. Beta, excluded from the SLA. `wss://stream.coingecko.com/v1?x_cg_pro_api_key=KEY` (or header). Server pings every 10 s; no pong in 20 s closes; reconnect with exponential backoff; planned disconnects on deploys.
- Channels: `C1` CGSimplePrice, `G1` OnchainSimpleTokenPrice (also has `reserve`, `total_reserve`, `pool_address` since 2026-09-30), `G2` OnchainTrade (as fast as ~0.1 s; fields include `txf` tx sender and `bn` block number since 2026-11-18, `ty` b/s, `vo` volume USD), `G3` OnchainOHLCV (intervals `1s,1m,5m,15m,1h,2h,4h,8h,12h,1d`, ~1 s), `G5` OnchainPoolStats (new 2026-11-13: per window `b,s,by,sl,bvo,svo` for `m5..h24`, ~7 s after a swap). Lookup format `network_id:pool_address`.
- Fit: a live "watch this token" mode (G2 large-sell stream, G5 sell-volume spike) is possible for the demo, but REST polling is simpler for a hackathon. Subscribing costs credits per message, so a busy pool on G2 is expensive.
- **Webhooks** (Basic+): `cg.coin.info.updated`, `cg.coin.price.moved` (top-100 only), `cg.coin.listed`, `cg.coin.exchange.added`; 10 credits per event; not useful for Solana long-tail onchain tokens.

---

## 7. Attribution requirements

Docs link to the guide from https://docs.coingecko.com/docs/useful-links ; content is at https://brand.coingecko.com/resources/attribution-guide (fetched via summarizer, so wording below is a faithful extract but re-read the page before shipping):

- **Onchain data (GeckoTerminal)**, our case. Text options: "On-chain data provided by GeckoTerminal", "Powered by GeckoTerminal", "Source: GeckoTerminal", or "Powered by CoinGecko API". Link to `geckoterminal.com`, or to `coingecko.com/en/api/` when the data comes from the CoinGecko API. Logo option: the GeckoTerminal logo with the matching hyperlink plus manually added text "On-chain data powered by" / "On-chain data provided by".
- **Price/market data (CoinGecko)**: "Data provided by Coingecko", "Price data by Coingecko", "Source: Coingecko", or "Powered by Coingecko API", linked to `coingecko.com` or `coingecko.com/en/api/`. Official logo from the Brand Kit (SVG/PNG), not altered, hyperlinked.
- Placement: visible and close to the data, above or below the dataset. Optional tracking: append `?utm_source=[projectname]&utm_medium=referral`.
- Don'ts: do not modify logos, remove or obscure attribution, credit CoinGecko for another provider's data, imply partnership/endorsement ("We partner with Coingecko", "Endorsed by Coingecko"), or use data without attribution; do not overload a page with attributions.
- The page states no difference between paid and free plans (UNVERIFIED beyond that).
- Practical: put one footer line "On-chain data powered by GeckoTerminal / Powered by CoinGecko API" with links on every screen showing API data, and credit `gt_score` as "GeckoTerminal GT Score". Do not word the product as "endorsed by" or "partnered with" CoinGecko, even though it is a CoinGecko hackathon (UNVERIFIED whether hackathon rules relax this; check the Long Tail rules).

---

## 8. Pitfalls and gotchas (collected)

1. **Network id vs asset platform id**: onchain endpoints use GeckoTerminal ids (`solana`, `eth`), CoinGecko coin endpoints use asset platform ids (`ethereum`; for Solana `solana`). "Always use Network IDs for /onchain endpoints" (https://docs.coingecko.com/docs/querying-onchain-data).
2. **Address case**: the docs do not discuss case sensitivity. Solana base58 addresses are case-sensitive by nature; pass mint and pool addresses exactly as given and never lowercase them (EVM lowercasing habits will break). UNVERIFIED from docs, standard base58 behavior.
3. **Wrapped SOL / stablecoins**: `top_traders` does not support stablecoins or wrapped native tokens (wSOL); `So11111111111111111111111111111111111111112` is the wSOL mint (the token OHLCV default example). Quote tokens in pools are usually wSOL/USDC; `include=quote_token` shows which. For OHLCV `token=base|quote|<address>` inverts the chart, and `currency=token` prices in quote token.
4. **Strings everywhere**: numeric values in JSON are strings (probe); `locked_liquidity_percentage`, `developer_holding_percentage`, `percentage`, `volume_in_usd`, `reserve_in_usd` are strings or null.
5. **Null vs missing**: wallet `price_usd/value_usd` null when unpriced; `balance` null when token unresolved; `market_cap_usd` null for unverified tokens; PnL fields null often; `holders.count`/`gt_score` null on very new tokens. Model all as nullable.
6. **Beta data**: holders (info `holders`, top_holders, holders_chart) and top_traders are Beta ("ongoing improvements to data quality, coverage, and update frequency"). Phrase findings with that caveat; do not over-claim.
7. **Metadata is user-controlled**: names, symbols, descriptions, websites, social handles, category strings are unvetted unless `gt_verified`. Treat as hostile text (prompt injection). Wallet `label` and trader `name` are labels from CoinGecko's address labeling, also data not instructions.
8. **Trades**: cursor must be passed back unchanged; invalid/expired cursor gives 400 (liquidity events and wallet trades docs): restart without it. `from`/`to` must both be present, window <= 30 days, neither in the future. Anomalous trades hidden by default. `tx_from_address` is the tx sender (can be a bot/router, not necessarily the economic owner).
9. **Pool vs token scope**: token-level endpoints (`tokens/{mint}/trades`, token OHLCV, token data) aggregate or pick the top pool; a rug often happens by draining one pool while others remain. For liquidity-drop incidents iterate pools from `tokens/{mint}/pools`.
10. **New pools only last 48 h** in `new_pools`; pools beyond page 10 need Analyst+.
11. **Pool OHLCV skips empty intervals** by default (counts below span*24).
12. **Holder data removal**: 16 non-Solana networks lose holder data effective 2026-12-01; irrelevant for Solana, but shows the data can disappear: keep holder signals optional.
13. **Docs defaults are examples**: many path params show example defaults (eth pool etc.); always send explicit `solana`.
14. **No SLA for WebSocket (beta)**; REST is the supported path.
15. Hidden dependency: `locked_liquidity_percentage` "updated daily" means it is stale intraday; LP "lock" does not cover creator-held LP tokens that are unlocked, and the percentage semantic (burned vs time-locked) is not documented (UNVERIFIED).

---

## 9. Ideas that make the product stronger (with backing endpoint)

1. **Dev wallet tracer (deterministic, auditable)**: `token info.developer_address` + `developer_holding_percentage`, then `N/wallets/{dev}/trades?token=<mint>` and `/transfers?token=<mint>&direction=out`. Output: "dev held X% at launch (unknown) / now Y%, sold $Z across N trades starting T", with `tx_hash` for each. The agent cites tx hashes; code verifies amounts. (Wallet endpoints, Analyst+.)
2. **Holder-exit scoring**: `top_holders?holders=40&include_pnl_details=true` -> count of top-40 holders with `realized_pnl_usd > 0` and `total_sell_count > 0`, and `% of supply` already sold by them (Beta, nulls common). Combine with `holders_chart` (count falling) for "exodus".
3. **Sell-pressure without paging**: `pool?include_volume_breakdown=true` gives `sell_volume_usd`/`net_buy_volume_usd` per m5..h24; a cheap first pass before spending trade-page budget. Also `price_change_percentage` m5..h24 and `transactions.*.sellers` vs `buyers` (few buyers, many sellers = distribution).
4. **LP safety check**: `locked_liquidity_percentage` + `include_composition` (base vs quote balance) + `liquidity_events?kind=remove&volume_in_usd_greater_than=` on PumpSwap/Meteora DAMM v2 pools. For other DEXs, fall back to OHLCV reconstruction (already planned).
5. **Minute/second OHLCV around the incident**: once a spike or crash is detected on hourly candles, refetch `ohlcv/minute?aggregate=1` (or `second`) with `before_timestamp` to pinpoint the minute and match it to trades via `trades/range?from=&to=` (ISO `YYYY-MM-DDTHH:MM`). Gives second-accurate timeline entries cheaply (one range window rather than paging a whole day).
6. **Peer baselines via Megafilter**: compare a token's top-10 %, holder count, reserve/FDV, sells/buys against pools in the same FDV and age band (`reserve_in_usd_min/max`, `fdv_usd_*`, `pool_created_hour_*`, `holder_count_*`, `top_10_holders_percentage_*`). Lets the agent say "top-10 holds 62%, peers in this band median 38%".
7. **Pump launch lifecycle**: `launchpad_details.graduation_percentage/completed/completed_at/migrated_destination_pool_address` -> timeline events "bonding curve at 83%", "graduated to PumpSwap at T", then use PumpSwap `liquidity_events` for the post-graduation pool. Category `pump-fun` pool lists give a base rate of how many same-day launches collapsed.
8. **Wallet mode risk scan**: balances (`reserve_in_usd_min` to hide dust, `total_reserve_in_usd` per holding, `h24_price_change_percentage`) -> flag holdings in tokens with tiny total reserve (can't be exited) -> deep-dive top flagged ones; wallet `pnl` token_stats for "realized loss / bag-holding" narrative. Wallet endpoints are the one new Dec-1 capability on Solana, so few competitors will use them.
9. **Community signal, labeled as crowd data**: `include_gt_community_data=true` -> `community_sus_report`, sentiment percentages. Show alongside, never as a deterministic input.
10. **Top traders as smart/dumb money**: `top_traders?sort=realized_pnl_usd_desc` vs `total_sell_usd_desc`; early profitable traders who exited = "smart money left". Beta; only tokens created after 2023-09-01.
11. **Cross-check CoinGecko listing**: `coingecko_coin_id` non-null means the project is CoinGecko-reviewed (metadata trustworthy per the docs); null means unvetted. Cheap trust tier.
12. **Agent-ecosystem hooks**: CoinGecko publishes an MCP server (`https://mcp.api.coingecko.com/mcp` keyless, `https://mcp.pro-api.coingecko.com/mcp` with key; 85+ tools per the AI-agents guide), a docs MCP (`https://docs.coingecko.com/mcp`), an installable Agent SKILL (https://github.com/coingecko/skills), a CLI (`@coingecko/cg`, `--dry-run`, `cg commands`) and **x402 pay-per-request** (insert `/x402/` after `/v3/`, USDC on Base/Solana/Polygon, 0.005 USDC per call, no API key). x402-enabled endpoints are only 5: simple price, onchain simple token price, search pools, trending pools by network, token data by address. So an x402 path can only serve the discovery/price side, not holders/trades. Marked experimental ("may change without notice"). https://docs.coingecko.com/ai-integration/x402 . Memory note: do not auto-install the Solana skill / MCP (Snyk E004); the same caution applies to the CoinGecko SKILL, which we already have.
13. **Prompt guidance from CoinGecko for agents** (https://docs.coingecko.com/docs/ai-agents-llm-apps): resolve IDs first with `/search`, include units, handle missing/null data explicitly, batch requests. Our design already matches; the "null is not zero" rule is worth putting in the agent system prompt.

---

## 10. Recent changes that matter (Oct to Dec 2026 changelog, https://docs.coingecko.com/changelog)

- 2026-12-01: wallet balances and transfers now support Solana (PnL and trades already did). Coins Megafilter added. Holder data removed for 16 non-Solana networks.
- 2026-11-20 and 11-18: holders added for more networks (not Solana-relevant); OnchainTrade WebSocket gains `tx_from_address` and `block_number`; `/search` returns `rwas`.
- 2026-11-13: WebSocket `OnchainPoolStats` (G5).
- 2026-11-16 (effective 11-25): ticker `coin_id`/`target_coin_id` fixed to match `/coins/list` (affects `/coins/{id}` tickers only).
- 2026-10-20: **anomalous trades** (`include_anomalous`, `is_anomalous`) and `is_nsfw` on token info.
- 2026-10-19: Megafilter `quote_token_addresses`, `quote_token_preset=rwa_stock`.
- 2026-10-16: **`liquidity_events` endpoint** added (Analyst+).
- 2026-10-06: Coin Insights now Analyst+.
- 2026-09: trades `trading_period/cursor/per_page` (09-08), trades range endpoints (09-07), wallet balances/transfers (09-09), wallet PnL/trades (09-23), enterprise multi-network endpoints (09-10).
- 2026-08-28: `community_data`/`developer_data` removed from coin endpoints.
- No breaking changes to the onchain token/pool endpoints we use were announced in Oct to Dec 2026.

---

## 11. Items I could not verify (explicit list)

1. Error response JSON body shape and 429 headers (not documented; OpenAPI lists only 200).
2. Whether `locked_liquidity_percentage` is populated for Solana pools, and its exact semantics (lock vs burn).
3. Value ranges and meaning of `gt_score_details.*` (and why `creation` still exists after the article says age was removed).
4. The non-"no" values of `mint_authority` / `freeze_authority` on Solana.
5. Whether `include_volume_breakdown`, `include_composition` and `locked_liquidity_percentage` actually work on Demo keys.
6. HTTP status/body returned when a Demo key calls an Analyst+ endpoint (code `10005` is listed but the status is not).
7. Pricing page numbers (taken via a summarizer; Pro+ and per-plan onchain access not confirmed; the docs themselves say limits "depend on plan").
8. Attribution rules for hackathon submissions specifically.
9. Case sensitivity of addresses (standard base58 assumption, not documented).
10. Any per-endpoint credit multipliers (none stated; assumed 1 per call).
11. Not read in depth: `/coins/{id}` full response, `/coins/categories`, derivatives, NFTs, RWAs, public treasury, exchange endpoints (not relevant to Solana token risk), and `/ai-integration/mcp-tools` (page referenced but not present in the mounted docs filesystem).
