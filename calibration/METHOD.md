# Calibration method (version 1)

**Question.** When one of Undertow's code signals fires for a Solana token today, is that token more likely to crash in the next week? How often does each risk level end in a crash?

This file was written and committed **before any outcome was measured**. The git commit that adds it together with the snapshot is the timestamp. The definitions below are not changed after outcomes are seen. A later change would be a new version with its own snapshot.

## Why prospective

CoinGecko keeps no history of top holders, and its trade endpoints cover only the last 24 hours. Signals computed today for a token that crashed last week would be computed from data after the crash, so they would "predict" what had already happened. So we record first and measure later.

## Cohort

- **Lists:** CoinGecko on-chain Solana lists, fetched once at snapshot time:
  - `new_pools`, pages 1 to 10
  - `trending_pools` (24h), pages 1 to 10
- **One token per base mint**, in list order, new pools first. Pools whose base token is SOL, USDC or USDT are skipped.
- **Cap:** at most 150 tokens from each source, 300 in all. The source (`new` or `trending`) is recorded for each token.
- **Why the cap is per source:** in a 5-token pilot run before this version was fixed, every brand-new pool was rated Critical on day 0. That pilot is not part of the data. Without a per-source cap, new pools would fill the cohort and leave nothing to compare the levels with.

This is not a random sample of Solana tokens. It covers the tokens people were looking at that day: very new launches and trending tokens. Results apply to that population only.

## Snapshot (day 0)

For each token, the production code path runs unchanged: `computeSignals(mint)` in `src/lib/analyze.ts`, the same path the watchlist uses. No AI is involved: the level and signals are code. The following is recorded:

- every signal: id, status, severity, value
- the level, and whether it was rated (`rated`: mint authority, freeze authority and liquidity were all checked)
- the token's USD price, from the top pool's latest hourly candle, priced in the token
- traded liquidity, from `countedLiquidity`
- the top pool address

A token whose collection fails is recorded with its error and excluded from the results. Excluded tokens are counted.

## Outcome (about 7 days later)

For each token:

- **Pools:** the token's pool list.
- **Price now:** the token's USD price from CoinGecko; if that is missing, the latest hourly close of the snapshot's top pool.
- **Liquidity now:** traded liquidity, computed the same way as at the snapshot.
- **Lowest price in between:** the lowest hourly low of the snapshot's top pool from the snapshot time to now, priced in the token.

**Primary outcome: crashed.** A token counts as crashed if any of these holds:

- CoinGecko lists no pool for it any more
- the price now is at or below 10% of the snapshot price
- liquidity now is at or below 10% of the snapshot liquidity

Otherwise it survived. When the snapshot had no price, or there is no end data at all, the outcome is unknown: the token is excluded and counted.

**Secondary outcome: crashed at any time.** The price was at or below 10% of the snapshot price at some hour in between. This catches pumps and dumps that later partly recovered.

## What is reported

- **Base rate:** the share of measured tokens that crashed.
- **By level:** crash rate for Low, Medium, High, Critical and Not rated.
- **By signal**, where *fired* means checked and rated medium or above, and *quiet* means checked and rated none or low:
  - crash rate when fired
  - crash rate when quiet
  - lift: the ratio of those two
  - recall: the share of crashed tokens where the signal had fired
  - the number of tokens where the signal was not checked

  Every rate comes with a 95% Wilson interval and its count. A signal that fired a few times gets a wide interval, and the report shows it.

The code is in `src/lib/calibration.ts`, tested in `src/lib/calibration.test.ts`. The runs are `scripts/calibration-snapshot.capture.ts` and `scripts/calibration-outcome.capture.ts`.

## Known limits

- **One week, one cohort.** Small samples give wide intervals. This is a first measurement, not proof.
- **Crash is defined by price and liquidity.** It says nothing about intent: a crash is not a claim that anyone did anything wrong.
- **New tokens crash often.** A high base rate makes any signal look predictive, so read lift together with crash rate, not crash rate alone.
- **Day-0 data can be thin.** Tokens younger than a day have little history, so some signals are unavailable for them. Those are counted as not checked.
