# Onchain data depth probe results

Measured 2026-12-06 with `pnpm probe:depth` (`scripts/probe-depth.mjs`), Pro base URL, network id `solana`, key plan reported by `/key` as `Other` (all Analyst+ endpoints answered 200). Fixtures are in `tests/fixtures/` (public data only, no headers).

Base path below: `N = /onchain/networks/solana`.

Tokens used:

- JUP (large): mint `JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN`, top pool `C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg`, reserve about $1.41M.
- small: HKR (HOKORI), mint `5DLMQuAJdQp4sWvPoNqNqLx8uEjWcFBaTLxLDRCBpump`, pool `5paZAEGK9gM9PzhCkXMrc8oEXAvj3HgpoCL9o46R6hDT`, reserve about $27.7k, 24h tx 8014, pool age 29.7 days. Picked from `N/trending_pools` because every `new_pools` candidate was minutes old (first attempt, BANI mint `HEtNrdZvXjf8hr6xSVeRBv754PqwjP3BnDqgVFF2pump`, had 1 hourly candle and an empty holders chart, so it says nothing about depth and was discarded).

## Endpoint table

| Endpoint (path + params used) | Status | Key fields (exact JSON paths) | Depth (measured) | Plan |
| --- | --- | --- | --- | --- |
| `N/tokens/{mint}/pools` | 200 | `data[].attributes.address`, `.name`, `.reserve_in_usd` (string), `.pool_created_at`, `.fdv_usd`, `.market_cap_usd`, `.price_change_percentage.{m5..h24}`, `.volume_usd.{..h24}`, `.transactions.h24.{buys,sells,buyers,sellers,unique_traders}`; `data[].relationships.{base_token,quote_token,dex}.data.id` (`solana_<mint>`, dex id e.g. `orca`) | JUP 20 pools, small 6 pools; snapshot only | all paid |
| `N/tokens/{mint}/info` | 200 | `data.attributes.mint_authority` ("no"), `.freeze_authority` ("no"), `.is_honeypot` ("unknown" on both tokens), `.holders.count`, `.holders.distribution_percentage.{top_10,11_20,21_40,rest}`, `.holders.last_updated`, `.gt_score`, `.gt_score_details.{pool,transaction,creation,info,holders}`, `.gt_verified`, `.developer_address`, `.developer_holding_percentage`, `.launchpad_details` (pump tokens), `.coingecko_coin_id`, `.categories` | snapshot only | all paid |
| `N/tokens/{mint}/top_holders?holders=40` | 200 | `data.attributes.holders[].{rank,address,label,amount,percentage,value}`, `data.attributes.last_updated_at` | 40 holders (Solana max 40) for both tokens; snapshot only | Analyst+ |
| `N/tokens/{mint}/holders_chart?days=7\|30\|max` | 200 | `data.attributes.token_holders_list[]` = `[ISO8601 string, holder_count int]`; `meta.token.{name,symbol,coingecko_coin_id,address}` | see below | Analyst+ (beta) |
| `N/pools/{pool}/trades` (default) | 200 | `data[].attributes.{block_timestamp,block_number,tx_hash,tx_from_address,kind,from_token_address,to_token_address,from_token_amount,to_token_amount,price_from_in_usd,price_to_in_usd,volume_in_usd,is_anomalous}`; `meta.next_cursor` | page 1 = 300 trades, JUP covers only 1.9h | all paid |
| `N/pools/{pool}/trades?trading_period=1d\|7d\|30d&per_page=300&cursor=` | 200 | same as above | cursor pagination; see below | trading_period/cursor/per_page: Analyst+ |
| `N/pools/{pool}/ohlcv/hour?limit=1000` and `/day?limit=1000` | 200 | `data.attributes.ohlcv_list[]` = `[unix_seconds, open, high, low, close, volume_usd]`; `meta.base`, `meta.quote` | see below | all paid |
| `N/pools/{pool}/liquidity_events?per_page=50` | 200 on supported DEX, 400 otherwise | `data[].attributes.{block_timestamp,kind (add\|remove),base_token_amount,quote_token_amount,base_token_price_in_usd,quote_token_price_in_usd,volume_in_usd,tx_hash,tx_from_address}`; `meta.next_cursor` | event history only from May 2026; PumpSwap and Meteora DAMM v2 only | Analyst+ |
| `/onchain/wallets/{address}/balances?networks=solana` | 200 | `data.attributes.{wallet_address,total_value_usd,total_holdings,networks[]}`, `data.attributes.balances[].{network,address,token_type (spl\|native),symbol,decimals,balance_raw,balance,price_usd,value_usd,total_reserve_in_usd,coingecko_coin_id}` | snapshot; note the path has no network segment, networks is a query param | Analyst+ (Solana added 2026-12-01) |
| `/search?query=bonk` | 200 | `coins[].{id,name,symbol,api_symbol,market_cap_rank}` (top-level `coins`, 25 results) | n/a | all |
| `/onchain/search/pools?query=bonk&network=solana` | 200 | `data[].attributes.{address,name,reserve_in_usd}`, `data[].relationships.base_token.data.id` | 20 pools | all |
| `N/new_pools`, `N/trending_pools` | 200 | same pool attributes as above | 20 pools each | all |

Docs-only (not called): `N/pools/{pool}/trades/range` and `N/tokens/{mint}/trades/range` (Analyst+, `from`/`to` required, max 30 day window, cursor), `N/tokens/{mint}/trades` (all pools for a token), `N/tokens/{mint}/top_traders`.

## History depth detail

holders_chart (`token_holders_list`):

| Token | days | points | first | last | span | granularity |
| --- | --- | --- | --- | --- | --- | --- |
| JUP | 7 | 463 | 2026-11-29T13:57Z | 2026-12-06T12:12Z | 6.93d | all data points (about 1 per 20 min) |
| JUP | 30 | 26 | 2026-11-06 | 2026-12-06 | 30d | daily-ish (26 points, not 30, so gaps exist) |
| JUP | max | 113 | 2024-10-07 | 2026-11-30 | 784d | weekly |
| small | 7 | 76 | 2026-11-29T23:56Z | 2026-12-06T12:08Z | 6.51d | irregular |
| small | 30 | 18 | 2026-11-07 | 2026-12-06 | 29d | gaps (18 of 30 days) |
| small | max | 6 | 2026-10-26 | 2026-11-30 | 35d | weekly |

Supported `days` values: `7`, `30`, `max` only (enum). `max` is weekly and its last point lags (2026-11-30), so use `30` or `7` for recent resolution. Holder count on the small token goes 28 (Oct 26) to 492 now.

trades:

- Default call: 300 trades, `meta.next_cursor` set. JUP page 1 covered only 1.9h (10:17Z to 12:13Z); small 1.7h.
- `trading_period=1d`, `per_page=300`, following `meta.next_cursor`: JUP returned 2119 trades over 23.8h (2026-12-05T12:25Z to 2026-12-06T12:13Z) and `next_cursor` became null, so the 1d window is fully reachable. It took about 8 requests (the script's loop stopped at 12). Busy pools cost many calls.
- `trading_period=7d` and `30d` are accepted on this plan (page 1 returned 200 with cursor); I did not page through them (call budget). Wallet field: `tx_from_address` (transaction sender). Amount fields: `volume_in_usd`, `from_token_amount`, `to_token_amount`. Side: `kind` = buy or sell.

OHLCV (`limit=1000`):

| Token | timeframe | candles | first | last | span |
| --- | --- | --- | --- | --- | --- |
| JUP | hour | 1000 (hit the limit) | 2026-10-22T21:00Z | 2026-12-06T12:00Z | 44.6d; older via `before_timestamp` |
| JUP | day | 183 | 2026-06-07 | 2026-12-06 | 182d |
| small | hour | 278 | 2026-11-06T18:00Z | 2026-12-06T12:00Z | 29.75d (limited by pool age) |
| small | day | 31 | 2026-11-06 | 2026-12-06 | 30d |

Candles with no trades are omitted unless `include_empty_intervals=true` (so count can be below span*24). Volume is index 5.

liquidity_events: JUP top pool and the small pool returned 400 `Liquidity events are not tracked for this network or DEX.` on the first run (small pool was a pump token pool); on the second run the small pool returned 200 with 0 events. A PumpSwap pool (`BW6QDjTJVoAZ54niFH7Wr7fcKBWcx6VHpmESXJ8FguUp`) returned 200 with 1 add event (2026-12-05T08:53Z). `per_page` max is 50 (100 gives 400).

Not found: any endpoint returning a time series of pool reserve (`reserve_in_usd`). `reserve_in_usd` exists only as a current snapshot on pool objects.

## Checkpoint evaluation

1. holders_chart under 7 days? No. `days=7` returns 6.93d (JUP) and 6.51d (small), which is the 7-day window as designed; `days=30` returns 30d (JUP) and 29d (small) and `max` returns 784d (JUP) and 35d (small, token age). Caveat: small-token 30d series has gaps (18 points).
2. trades cover last 24h? Yes, with pagination. One page covers only about 1.7 to 1.9h on busy pools; `trading_period=1d` plus `cursor` reached 23.8h for JUP in about 8 requests (2119 trades). Needs Analyst+ plan (works on this key). Cost: many calls on busy pools, so the agent should cap pages (for example a `trade_volume_in_usd_greater_than` filter for large-sell detection, or accept partial coverage).
3. OHLCV under 7 days? No. Hourly: 44.6d (JUP, hit the 1000 limit), 29.75d (small, limited by pool age). Daily: 182d (JUP), 30d (small).
4. liquidity history exists? Partially. No reserve time series exists. `liquidity_events` (add/remove) exists only for PumpSwap and Meteora DAMM v2 on Solana, with data from May 2026; other DEXs return 400. So per the brief, the liquidity-drop incident should be derived from hourly OHLCV (volume collapse plus price drop over 30%) combined with large sells in trades, and may additionally use `liquidity_events` kind=remove when the pool's dex is `pumpswap` or Meteora DAMM v2 (check `relationships.dex.data.id`).

No STOP condition is triggered; the timeline can proceed.

## Notes and gotchas for later tasks

- All numeric API values are strings (`reserve_in_usd`, `volume_in_usd`, prices); parse with Number.
- `is_honeypot` is the string `"unknown"` for both probed tokens, so it is not a usable signal by itself. `mint_authority` and `freeze_authority` are the strings `"no"` (and presumably `"yes"`; not observed). Both tokens had `"no"`, so the "yes" form is unverified.
- `holders.count` and `gt_score` are `null` for very new tokens.
- `top_holders` `label` was `null` for the top JUP holder; `percentage` is a string.
- Prompt-injection note: `info` fields such as `description`, `websites`, token and pool names are user-controlled text; treat as untrusted data before sending to an LLM.
- Total API calls across all runs of the probe: about 27 + 36 + 38 (three runs while fixing parsing and params); a clean single run is 38.

## Addendum: token-level trades, wallet trades/pnl, top traders

Run with `pnpm probe:depth -- --extras` (6 calls). Wallet used is the rank-1 JUP top holder (public address from `jup.top_holders.json`).

| Endpoint | Status | Key fields | Notes |
| --- | --- | --- | --- |
| `N/tokens/{mint}/trades` | 200 | same as pool trades plus `data[].attributes.pool_address` and `.pool_dex`; `meta.next_cursor` | Page 1 = 300 trades covering only 0.1h (12:13Z to 12:17Z) across all JUP pools, versus 1.9h for the single top pool. Token-level feed is about 20x denser per page, so 24h coverage needs far more pages; use the pool endpoint (or `trades/range`) for the timeline. Fixture: `jup.token_trades.json`. |
| `N/wallets/{address}/trades` | 200 | same trade attributes; `meta.next_cursor` | 0 trades for the JUP rank-1 holder (a treasury/lock wallet, never trades). Path is under `/networks/solana`. Fixture: `wallet.trades.json` (empty result, shape not verified). |
| `/onchain/wallets/{address}/pnl?networks=solana` | 200 | `data.attributes.{wallet_address,total_realized_pnl_usd,total_unrealized_pnl_usd,total_tokens,networks,token_stats}` | Fixture: `wallet.pnl.json`. |
| `N/tokens/{mint}/top_traders` | 200 | `data.attributes.traders[].{address,realized_pnl_usd,unrealized_pnl_usd,token_balance,average_buy_price_usd,average_sell_price_usd,total_buy_count,total_sell_count,total_buy_token_amount,total_sell_token_amount,total_buy_usd,total_sell_usd,explorer_url}` | 10 traders by default. Fixture: `jup.top_traders.json`. |
| `/onchain/wallets/{address}/balances?networks=solana` | 200 | see main table | Not under `/networks/solana`. Fixture: `wallet.balances.json`. |

Correction to the controller note about honeypot: the Solana token info response DOES contain `data.attributes.is_honeypot`, but its value was the string `"unknown"` for both tokens, so it carries no signal. Exact paths: `data.attributes.mint_authority`, `data.attributes.freeze_authority` (both `"no"` for JUP and HKR), `data.attributes.is_honeypot`.

Final call count: about 27 + 36 + 38 + 6 = 107 across all runs (over the ~60/70 budget because of three re-runs of the full probe while fixing timestamp parsing, `per_page` limits and small-token selection; a clean full run is 38 plus 6 for extras).

## Fixtures are sanitized

`tests/fixtures/*.json` are sanitized copies; raw recordings stay in gitignored `tests/fixtures/raw/` (`pnpm probe:depth` writes there, `pnpm fixtures:sanitize` produces the committed files). Addresses and signatures are replaced by deterministic placeholders. Use these names in tests: `MINT_JUP`, `MINT_SMALL`, `MINT_WSOL`, `MINT_USDC`, `MINT_001`..., `POOL_001`..., `WALLET_001`.... Trade tx hashes are `redacted-tx-NNNNN` and trade/event ids are `trade-NNNNN`. Trades arrays are trimmed to 100 items; cursors are `CURSOR_REDACTED`. Real JUP and small-token mints are listed in `tests/fixtures/README.md`. The JSON shape and all numbers, timestamps, names and symbols are unchanged. `top_holders` `percentage` is a percent (24.776 means 24.776%). Trade `kind` is the sender's view versus the pool base token (e.g. a JUP sell is from `MINT_JUP` to `MINT_WSOL`). Exact pool and wallet addresses quoted earlier in this document are the real public ones.

## Smoke test: measured cost (2026-12-06, real keys, model claude-opus-5-5)

Run through `analyzeToken` directly (MemoryKV, test wallet, plan pro), not through the HTTP route. Numbers come from the per-analysis `"evt":"analysis"` log line.

| Token | Result | costUsd | API calls | Tool calls | Input tok | Output tok | Kept (key points / findings / events) | Rejected | Time |
|---|---|---|---|---|---|---|---|---|---|
| JUP | report, level High | 0.4094 | 3 | 4 | 76,958 | 3,055 | 2 / 2 / 1 | 7 | 33.7 s |
| Small token (search "cat", pool reserve ~$205k) | report, level High | 0.2203 | 2 | 2 | 38,189 | 2,031 | 1 / 1 / 0 | 10 | 24.0 s |
| Random mint, not on CoinGecko | 404 not_found, agent not called | 0 | 0 | 0 | 0 | 0 | - | - | 0.4 s |

Observations:
- JUP is above the $0.30 per-analysis target (the hard cap is $0.50). Cost is input-driven: tool results make up most of the ~77k input tokens.
- The verifier rejected more claims than it kept (7 vs 5 for JUP, 10 vs 2 for the small token). The rejection reasons were not captured in this run.
- The serialized result was 0.85 to 0.93 MB.
- The first attempt at this run spent about the same again, but its log output was hidden by vitest, so it is not in the table.

## Smoke test after the verifier fixes (2026-12-06)

The first run's rejections came from our code, not from the agent. Derived evidence `{value, inputs}` could not be cited without a path. Tool-result paths had a `data.` prefix that the stored value does not have. Numbers that code summaries print were not stored as evidence. Durations written as "7 days" were not treated like "7d". Wallet addresses were parsed as numbers. Cost was logged at Opus rates for every model. All of these are fixed in commits 6bfcf74..2261ab4.

Claims kept and rejected by model and run (key points / findings / events). Costs are real per-model rates, so Opus figures are estimates from token counts.

| Model | Run | JUP kept | JUP rejected | Small token kept | Small token rejected | Cost per analysis |
|---|---|---|---|---|---|---|
| Opus 5.5 | before fixes | 2 / 2 / 1 | 7 | 1 / 1 / 0 | 10 | ~$0.20-0.37 |
| Sonnet 5.5 | before fixes | 0 / 0 / 0 | 11 | 0 / 0 / 0 | 10 | ~$0.11-0.16 |
| Haiku 5.5 | before fixes | 2 / 2 / 0 | 10 | 0 / 1 / 0 | 12 | ~$0.01 |
| Haiku 5.5 | after derived and path fixes | 3 / 3 / 1 | 8 | 3 / 2 / 0 | 8 | $0.010 |
| Haiku 5.5 | after round 2 (address strip, partial) | 3 / 8 / 1 | 1 | 2 / 2 / 1 | 7 | $0.007 |
| Haiku 5.5 (default) | with the feedback round (3957913) | 3 / 9 / 1 | 1 (10 before feedback) | 3 / 9 / 1 | 0 (5 before feedback) | $0.011 / $0.015 |

Most of the remaining rejections are agent citation mistakes: a % figure without `unit: "pct"`, a USD figure marked as pct, clock times in the text, and a duration with no figure.

The feedback round sends the rejected claims back to the agent once, with a reason and a fix hint for each. The agent then fixed nearly all of them. The cost is one extra API call, about $0.003 to $0.005.

## Result size (2026-12-06)

The serialized analysis result is sent to the browser and cached in KV. Upstash rejects requests over about 1 MB. Real results measured 0.85-0.93 MB. Commits b16856f and 0722840 slim only the copy that is returned and cached; the agent and the verifier still use the full evidence.

With the JUP fixtures through the collector (1,200 trades, 20 pools, 40 holders, 1,000 hourly candles), the result went from 1,006,032 B to 296,504 B, or about 193 KB with an empty developer trade history.

- Every figure of a kept claim or agent event still resolves to the same value in the slimmed evidence. Any record where it would not is kept whole.
- Rows that are dropped are counted in `omitted`.
- A hard cap of 700 KB replaces unreferenced records with an omitted marker.
