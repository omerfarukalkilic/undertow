# Onchain fixtures

Recorded 2026-12-06 from the CoinGecko Pro API (network `solana`) by `pnpm probe:depth`, then sanitized by `pnpm fixtures:sanitize`.
Raw recordings live in `tests/fixtures/raw/` (gitignored). Never commit raw files: tx signatures and ids trip the secret scanner.

## Placeholder scheme

Every Solana address or signature (base58, 32 to 88 chars) is replaced by a deterministic placeholder; the same input string always maps to the same placeholder, so repeated activity by one wallet stays linkable.

| Placeholder | Meaning |
| --- | --- |
| `MINT_JUP`, `MINT_SMALL`, `MINT_WSOL`, `MINT_USDC` | fixed mints (table below) |
| `MINT_001`... | any other token mint |
| `POOL_001`... | pool addresses (ids become `solana_POOL_001`) |
| `WALLET_001`... | wallet / owner / sender / developer addresses |
| `redacted-tx-NNNNN` | transaction signatures (`tx_hash`) |
| `trade-NNNNN` | trade and liquidity event ids |
| `CURSOR_REDACTED` | pagination cursors |
| `https://example.invalid/image.png` | image URLs |

Numbers, timestamps, names and symbols are unchanged. `top_holders` `percentage` is a percent (24.776 means 24.776%, not a fraction). Trade `kind` is the sender's view relative to the pool base token (e.g. a JUP sell is from `MINT_JUP` to `MINT_WSOL`). Trades arrays are trimmed to the 100 most recent.

## Mint table (public mints)

| Placeholder | Real mint |
| --- | --- |
| `MINT_JUP` | `JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN` (Jupiter) |
| `MINT_SMALL` | `5DLMQuAJdQp4sWvPoNqNqLx8uEjWcFBaTLxLDRCBpump` (HOKORI, HKR) |
| `MINT_WSOL` | `So11111111111111111111111111111111111111112` |
| `MINT_USDC` | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` |

## Files

- `jup.*`: Jupiter (large token). `small.*`: HKR (pool reserve about $27.7k). `pumpswap.liquidity_events.json`: a PumpSwap pool.
- `*.pools.json`: `N/tokens/{mint}/pools`. `*.info.json`: token info (mint/freeze authority, holders, gt_score). `*.top_holders.json`: top holders (40).
- `*.holders_chart.json` (days=max), `*.holders_chart.d7.json`, `*.holders_chart.d30.json`: `token_holders_list` = `[ISO time, count]`.
- `*.trades.json`: pool trades page 1 (trimmed to 100). `jup.token_trades.json`: token-level trades (all pools, has `pool_address`, `pool_dex`).
- `*.ohlcv_hour.json`, `*.ohlcv_day.json`: `data.attributes.ohlcv_list` = `[unix s, o, h, l, c, volume_usd]`.
- `small.liquidity_events.json` (empty), `pumpswap.liquidity_events.json`: add/remove events.
- `wallet.balances.json`, `wallet.pnl.json`, `wallet.trades.json` (empty result), `jup.top_traders.json`.
- `search.pools.json` (`/onchain/search/pools?query=bonk&network=solana`), `search.coins.json` (`/search?query=bonk`).

- `pool.details.json`: HANDCRAFTED (not recorded). Modeled on the documented `GET N/pools/{pool}?include_volume_breakdown=true&include_composition=true` response (`buy_volume_usd`/`sell_volume_usd`/`net_buy_volume_usd` per m5..h24, `locked_liquidity_percentage`, composition fields). Real Solana shape is unverified; the schema is tolerant (all optional/nullable).
