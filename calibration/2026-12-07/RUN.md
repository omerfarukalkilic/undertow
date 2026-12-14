# Run notes: snapshot 2026-12-07 (method version 1)

- **Cohort fetched:** 2026-12-07T13:07:14Z. 300 tokens: 150 from `new_pools`, 150 from `trending_pools`.
- **Signals recorded:** between 13:07:14Z and 13:13:44Z. Each record keeps its own `at`, and the outcome is measured from that time.
- **Three passes:** the first ran 4 tokens at a time. 135 tokens failed with "Market data sources failed": CoinGecko answered `rate_limited` for both the pool list and the token info. The script resumes, so later passes collected only the failed tokens: 2 at a time (23 still failed), then 1 at a time (none failed). A failed collection records no signals, so a retry cannot replace data that was already recorded.
- **Result:** 300 of 300 recorded.

  | Level | Tokens |
  |---|---|
  | Critical | 192 |
  | High | 45 |
  | Medium | 41 |
  | Not rated | 22 |
  | Low | 0 |

  5 tokens have no day-0 price. Under the method their outcome will be "unknown", unless their pools are gone by then.
- **No Low-rated token in the cohort.** The results cannot show how often Low-rated tokens crash. That needs a cohort of older, established tokens.
- **New pools have no holder data.** For all 150 new pools, CoinGecko had no holder data, so the holder signals are "not checked" for them. They are counted that way, not as quiet.
- **Outcome run:** 2026-12-14, with `scripts/calibration-outcome.capture.ts` (about 3 CoinGecko calls per token). The first run (13:14 UTC, 4 tokens at a time) hit the API rate limit on 60 tokens; its files are kept unchanged in `run1-rate-limited/`. It was re-run at 13:15 UTC one token at a time (`CAL_CONCURRENCY=1`): 3 fetches failed. `outcome.json` and `report.json` are from that run.
