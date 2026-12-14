# Undertow roadmap

Undertow answers one question about a Solana token: **how risky is it, and why?** Code sets the level, an AI agent explains what happened, and a verifier drops every claim the data does not back.

This roadmap is a plan, not a promise. Each item starts from a limit the current version has.

## What will not change

- **Code sets the risk level.** The AI explains it and cannot change it.
- **The verifier checks every claim.** Each figure is compared with the record it cites. Claims that fail are dropped and shown as rejected, not hidden.
- **No advice and no accusations.** Undertow never says buy, sell or hold, never calls a token safe, and never judges anyone's intent. It only says what the data shows.
- **Missing data is shown.** When a critical check is missing, the result is "Not rated", not a confident guess.

## Shipped (hackathon version, December 2026)

- **Full analysis:** 22 code signals, an incident timeline, an AI report with evidence ids, and rejected claims shown openly.
- **Q&A on a report:** the agent answers from the evidence and may fetch a little more. Answers go through the same verifier.
- **Markets:** trending and new Solana tokens from CoinGecko, each with a quick check. A quick check never shows "Low"; a cached full analysis takes priority.
- **Token page:** price, market numbers and a candle chart before anything is analysed.
- **What changed since you last looked**, a watchlist with a daily check for Pro, and a wallet scan.
- **Case files** of real pump-and-crash tokens, each card with its archived price line, and share cards for reports.
- **A report chart that reads like a market chart:** price line, volume by hour direction, and every timeline event pinned on the line at its hour.
- **One design across the site,** checked at desktop width and at 390 px on a phone, with a visible keyboard focus.
- **Sign-in and Pro:** sign in with a Solana wallet, and a Pro pass paid in USDC (currently a devnet test payment).

## Measured: are the signals right?

On 2026-12-07 we recorded the code signals and levels of 300 Solana tokens: up to 150 new pools and up to 150 trending tokens. The method and the outcome code were committed with the data, before any outcome existed. We wrote the record first because CoinGecko keeps no history of holders and only a day of trades. Signals computed after a crash would "predict" what had already happened.

On 2026-12-14 we measured what happened to each token. **Crashed** means the token's pools are gone, or its price or liquidity is at or below 10% of the day-0 value. Critical tokens crashed in 126 of 190 cases (66%), High in 1 of 43, Medium in 0 of 40. Results per signal, with 95% intervals: https://undertowscan.vercel.app/calibration.

Next steps from these numbers, not from intuition:

- **Weak signals:** mint and freeze authority, top-10 share and the holder spike and drop events did not raise the odds in this cohort. Re-weigh them, or explain in the report why they still matter.
- **A Low-rated cohort:** no token was rated Low, so the next cohort adds older, established tokens.
- **More weeks:** one cohort and one week is a first measurement. Repeat it weekly.

Method: `calibration/METHOD.md`.

## Next: closing today's limits

| Limit today | Plan |
|---|---|
| The Pro pass is a devnet test payment | Mainnet USDC payments with the same on-chain verification, plus card payment |
| Markets refreshes every 60 s | A live feed of new tokens from CoinGecko's WebSocket (`OnchainNewToken`), through a small server-side relay so the API key never reaches the browser. Each new token gets a quick check within seconds of its first pool. |
| Watchlist changes are seen only in the app | Alerts by Telegram, email or push, with the same evidence links. Pro checks move from daily to hourly. |
| A report is cached for 15 minutes, then gone | A kept history per token, so the timeline and "what changed" cover weeks, not one visit |
| The phone layout is checked at 390 px, but it is a website | An installable app (PWA) with alerts |

## Later: better signals

- **Keep measuring.** Repeat the cohort every week and publish each round next to the last one. Change a rule only when the numbers support it.
- **Launch-time patterns:**
  - wallets that bought in the first blocks and sold together
  - a developer who launched earlier tokens that crashed (repeat-deployer history)
  - liquidity that was added and pulled within hours

  Each one is a code signal with evidence, like the current ones.
- **Explain changes in plain language.** When a watched token's level moves, the agent writes the one-paragraph "why now", and it goes through the verifier.

## Later: where it is used

- **A public API and an embeddable badge** for wallets, launchpads and explorers. The badge shows the code level, the coverage and a link to the evidence, never an AI verdict on its own.
- **A check before you swap:** a browser extension that shows the level and the top reasons before a swap is confirmed.
- **More chains.** CoinGecko's onchain data covers other networks. Only the authority checks are Solana-specific, so other chains need an adapter for those and nothing else.

## How we will know it works

- **"Worth knowing?" answers:** watchlist alerts already ask "worth knowing? yes/no" and log the answer. Target: most alerts answered yes.
- **Signal precision:** from the outcome set above, published per signal.
- **Rejected claims:** the share of AI claims the verifier drops, tracked per model. Falling over time, and never silently.
- **Cost per analysis:** about $0.01–0.015 today. Kept low enough that a free tier stays possible.
