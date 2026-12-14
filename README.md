<p align="center">
  <img src="docs/readme/logo.svg" width="112" alt="Undertow logo">
</p>

<h1 align="center">Undertow</h1>

<p align="center"><strong>The chart shows the surface. Undertow shows the current.</strong></p>

<p align="center">A Solana token risk agent: code sets the level, an AI agent finds what happened,<br>and every number it writes is checked against evidence.</p>

<p align="center">
  <a href="https://undertowscan.vercel.app"><img src="https://img.shields.io/badge/live-undertowscan.vercel.app-e6fa71?labelColor=050606&style=flat" alt="Live: undertowscan.vercel.app"></a>
  <img src="https://img.shields.io/badge/track-AI%20Agents-8ab4f8?labelColor=050606&style=flat" alt="Track: AI Agents">
  <img src="https://img.shields.io/badge/data-CoinGecko%20API-8dc63f?labelColor=050606&style=flat" alt="Data: CoinGecko API">
  <img src="https://img.shields.io/badge/chain-Solana-9945ff?labelColor=050606&style=flat" alt="Chain: Solana">
  <img src="https://img.shields.io/badge/agent-Claude%20Haiku%205.5-d97757?labelColor=050606&style=flat" alt="Agent: Claude Haiku 5.5">
  <img src="https://img.shields.io/badge/tests-879%20passing-3fb950?labelColor=050606&style=flat" alt="Tests: 879 passing">
</p>

<p align="center">
  <a href="https://undertowscan.vercel.app"><b>Live app</b></a> ·
  <a href="https://youtu.be/GoelcCrIfUI"><b>Demo video</b></a> ·
  <a href="https://undertowscan.vercel.app/cases"><b>Case files</b></a> ·
  <a href="#why-it-is-different"><b>How it works</b></a> ·
  <a href="https://undertowscan.vercel.app/calibration"><b>Calibration</b></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/divider.svg">
  <img src="docs/readme/divider-light.svg" width="100%" alt="">
</picture>

Undertow is a Solana token risk agent for the CoinGecko x Superteam "Long Tail" hackathon (AI Agents track).
Paste a mint, search by name, or scan a wallet, and get an answer to one question: **how risky is this token, and why?**

- The **risk level** (Low / Medium / High / Critical) is computed by code, deterministically. The AI cannot change it.
- The **reasons** are written by an AI agent that investigates the token with a limited set of tools. Every figure it states is checked against evidence, and unsupported claims are dropped and listed. So is any sentence that gives buy/sell/hold advice, calls the token safe, or states an overall level other than the computed one: checked in code, not only asked for in the prompt.
- Not financial advice. The risk level is ours, not a CoinGecko rating.

https://github.com/user-attachments/assets/598257ca-13eb-435d-91dc-682f2c9b0019

<sub>88 s demo, also on [YouTube](https://youtu.be/GoelcCrIfUI). Made with Remotion from captures of the live site; source in [`video/`](video/README.md).</sub>

![Undertow home: the archived So Did Jesus case, -92% from the peak, with its events pinned on the price line](docs/screenshots/home.png)

## Why it is different

1. **Deterministic level, and why.** Rule-based signals produce the level in code (`src/lib/signals/level.ts`). Same data, same level, every time. The same function returns the rule it applied (any critical signal, or two independent high ones, make Critical; one high or three medium make High) and the signals it counted, so every badge can say why: the report shows a "Why Critical" block with each deciding signal, its figure, its evidence and one plain sentence on what it means for a holder (`src/lib/level-why.ts`, fixed text, not AI); Markets and the watchlist show the short form under the badge ("2 high: Pump and dump, Holder spikes"). The agent then explains the same signals in 1 to 3 everyday sentences, checked by the verifier like every other claim. It cannot change the level.
2. **The agent really investigates.** It starts from the signals and decides where to dig: pool trades, OHLCV, top holders with PnL, holder-count history, pool details, or what a selling wallet did with its other tokens. Up to 6 tool calls and a hard per-analysis cost cap. Result: an **incident timeline** (liquidity drops, holder exits, large or repeated sells, volume spikes, pump and dump, dev sells), not just a snapshot.
3. **Unsupported claims are rejected by code.** The verifier (`src/lib/verify.ts`) compares every number in every claim with the evidence it cites. A claim that does not match is removed from the report and shown under "rejected claims" in the expert layer.
4. **No level from partial data.** A coverage line by the level says how many checks completed and which are missing. When mint/freeze authority or the pool list could not be checked, the report says **Not rated** instead of giving a confident level from what is left.
5. **What changed since you last looked.** Opening a token again shows, above the report, the level change, the signals whose rating moved (with the rule's summary and evidence) and the events that are new since your earlier look. A **watchlist** (Free 3 tokens, Pro 12) re-checks followed tokens with code-only signals (no AI) and lists the changes worth a look: a higher level, a signal that turned high or critical, a new large sell, developer sell or liquidity drop. Pro lists are checked daily by a cron job and the header shows the unread count; every item asks "worth knowing? yes/no", which is logged as the feature's success measure.

6. **What happened, on the chart.** The report draws the top pool's hourly candles from its own evidence as a price line over its area, with volume bars by hour direction, and pins each timeline event that falls in the shown range on the line at its hour in its severity colour. Clicking a pin opens the event, its evidence and the rule that found it. Nothing in the chart is fetched again; the line between hourly closes is a monotone curve, so it adds no high or low the data does not have.
7. **Ask about this report.** A question about a report goes to the agent, which answers from the report's evidence and may fetch a little more with the same tools. The answer goes through the same verifier: figures that do not match are dropped and listed. Free 3 questions a day, Pro 20.
8. **Case files.** `/cases` holds real analyses of real tokens (four that pumped and crashed in early December 2026, and JUP for contrast), archived as they came out with their timeline, AI report and any claims the verifier rejected. They are captured with `scripts/find-cases.mjs` (finds pump-then-crash pools via the pool megafilter and hourly OHLCV) and `scripts/capture-cases.capture.ts` (runs the real pipeline; see `vitest.capture.config.mts`). The card headlines only restate numbers from each report's own timeline, which a test checks, and never call a token a scam. Each card draws the case's archived price line with three figures computed from the same candles (largest drop from an earlier high close, high close, recorded hours). Reports also have share cards (Open Graph images) built from the cached report, never from a new analysis. The `/example` page is different: a guided layout sample with a sample AI report.

Existing token-safety demos mostly score a snapshot (GT Score, mint/freeze authority, top-10 share) or let an LLM cite its calls. Here the focus is on what happened to the token over time, with a verifier that refuses ungrounded figures.

## Are the signals right?

On 2026-12-07 the code signals and levels of 300 Solana tokens (150 new pools, 150 trending) were recorded with the production code path and committed together with the method (`calibration/METHOD.md`) before any outcome existed. The record comes first because CoinGecko keeps no history of holders and only a day of trades, so signals computed after a crash would "predict" what had already happened. On 2026-12-14, a week after the last record, the outcome was measured. Crashed means: no pool left, or price or traded liquidity at or below 10% of day 0.

| Day-0 level | Crashed within a week | 95% interval |
|---|---|---|
| Critical | 126 of 190 (66%) | 59% to 73% |
| High | 1 of 43 (2%) | 0% to 12% |
| Medium | 0 of 40 (0%) | 0% to 9% |
| Not rated | 17 of 19 (89%) | 69% to 97% |

292 of 300 tokens were measured (5 had no day-0 price, 3 outcome fetches failed). No token was rated Low on day 0, so this cohort says nothing about Low.

What it shows, and what it does not:
- The levels separate: Critical tokens crashed far more often than High and Medium ones.
- Most crashes are liquidity leaving the pool (139 of 144), not only price.
- Pool age, liquidity and the GeckoTerminal score carry most of the separation. Developer sells, developer holding, liquidity drops and repeated sells also raised the odds (lift 1.6 to 2.1).
- Some signals did not help in this cohort: mint and freeze authority, top-10 share, and the holder spike and drop events fired on tokens that crashed less often than the rest. Many new pools had no holder data, so those signals were often not checked.
- One week and one cohort is a first measurement, not proof.

Full tables: https://undertowscan.vercel.app/calibration. Data: `calibration/2026-12-07/` (`snapshot.json`, `outcome.json`, `report.json`). The first outcome run hit the API rate limit on 60 tokens and was re-run a minute later one token at a time; its files are kept unchanged in `calibration/2026-12-07/run1-rate-limited/`. See `ROADMAP.md`.

## Screenshots

Taken from https://undertowscan.vercel.app on 2026-12-09, signed out.

**Markets.** Trending tokens and new pools, each with a quick code-only check (mint and freeze authority, liquidity, market signals); filter by level. Under each badge, the signals that set it.

![Markets page with the risk column and level filters](docs/screenshots/markets.png)

**Report.** Level computed by code with its coverage line, the AI summary and three key points, each citing evidence ids. This is the archived VIDA case file.

![VIDA report: Critical risk, AI summary and three key points with evidence ids](docs/screenshots/report.png)

**Why this level.** The rule code applied and the signals it counted, each with its figure, evidence and what it means in plain words. New analyses add the agent's own plain-language explanation on top, verified like every claim.

![Why Critical: four high signals with figures, evidence ids and a plain sentence each](docs/screenshots/why.png)

**What happened, on the chart.** Timeline events pinned on the pool's hourly price line; the selected event links to its evidence. The full incident timeline follows below the chart.

![Price and volume chart with pinned events and the selected pump and dump event](docs/screenshots/chart.png)

**Case files.** Real analyses of tokens that pumped and crashed, archived as they came out, with JUP for contrast.

![Case files page with five archived analyses](docs/screenshots/cases.png)

## Deploy

Built for Vercel with Upstash Redis.

1. Create an Upstash Redis database and import the repo into Vercel.
2. In the Vercel project, set the production variables from the table below: `COINGECKO_API_KEY`, `ANTHROPIC_API_KEY`, `SOLANA_RPC_URL`, `SESSION_SECRET` (32+ random characters), `APP_DOMAIN` (the deployed host, no scheme), `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and `CRON_SECRET` for the daily watchlist check. For Pro payments add `PRO_TREASURY_ADDRESS`; `SOLANA_PAYMENT_NETWORK` stays `devnet` unless you mean to take real USDC.
3. Deploy. `vercel.json` schedules `/api/cron/watch` daily at 06:00 UTC; Vercel sends `CRON_SECRET` as the bearer. With a required variable missing, API routes answer 503 `misconfigured` and the log names it.

## Quick start

Requirements: Node.js 22.9 or newer (`engines` in `package.json`; the `pnpm probe` scripts use `node --env-file-if-exists`; tested on Node 26), pnpm 10, a CoinGecko API key (Analyst plan for full coverage), an Anthropic API key, and a Solana mainnet RPC URL for the mint/freeze authority checks.

```bash
pnpm install
cp .env.example .env.local   # then fill in values
pnpm dev                     # http://localhost:3000
```

Copy `.env.example` to `.env.local` and fill in values (format: `NAME=value`, one per line).

Other scripts: `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm secrets` (gitleaks), `pnpm probe` and `pnpm probe:depth` (live CoinGecko probes, results in `docs/probe-results.md`).

With no Upstash configured, the app uses an in-memory KV. That is for **local use only** (state is lost on restart and not shared between instances). Locally, routes that use the session (sign-in, analysis, Pro) also need `SESSION_SECRET`; without it they answer 503 `misconfigured` and the server log names the missing variable.

### Environment variables

Names only. Keys are read on the server only; there are no `NEXT_PUBLIC_` secrets.

| Name | Required / default | Purpose |
| --- | --- | --- |
| `COINGECKO_API_KEY` | required | CoinGecko API key |
| `COINGECKO_API_PLAN` | `pro` (or `demo`) | Selects base URL and header. With `demo`, endpoints not on the plan show as "unavailable" and are left out of the level |
| `ANTHROPIC_API_KEY` | required in production; needed for AI analysis | Claude API key for the agent |
| `ANTHROPIC_MODEL` | `claude-haiku-5-5` | Model used by the agent. Haiku is the default (about $0.01 per analysis); `claude-sonnet-5-5` and `claude-opus-5-5` stay selectable |
| `SOLANA_RPC_URL` | required (mainnet RPC) for full checks; required in production | Mainnet RPC for data (mint account, wallet token accounts). Without it the mint/freeze authority checks are unavailable (the report warns that the level may be understated) and the wallet scan fails |
| `SOLANA_PAYMENT_NETWORK` | `devnet` | `devnet` or `mainnet-beta`, Pro payment only |
| `SOLANA_PAYMENT_RPC_URL` | optional | RPC for payment verification (devnet public RPC is the fallback) |
| `PRO_TREASURY_ADDRESS` | needed for Pro payments | Address that receives USDC |
| `PRO_PRICE_USDC` | `5` | Pro pass price (30 days) |
| `SESSION_SECRET` | required in production, 32+ characters | HS256 key for the session cookie |
| `APP_DOMAIN` | required in production | Expected SIWS domain (`host[:port]`). Outside production the request Host is the fallback |
| `LLM_DAILY_BUDGET_USD` | `5` | Global daily LLM spend cap (Free analyses may use 60% of it) |
| `UPSTASH_REDIS_REST_URL` | required in production | Upstash KV (quota, budget, cache, locks, sign-in nonces) |
| `UPSTASH_REDIS_REST_TOKEN` | required in production | Upstash KV token |
| `CRON_SECRET` | needed for the daily watchlist check | Bearer token Vercel Cron sends to `/api/cron/watch` (`vercel.json`, 06:00 UTC); without it only that route answers 503 |

## How the CoinGecko API is used

Data by [CoinGecko API](https://www.coingecko.com/en/api). All calls are server-side through one typed client, `src/lib/coingecko/client.ts` (zod-validated responses). Base URL `https://pro-api.coingecko.com/api/v3` (demo plan: `https://api.coingecko.com/api/v3`). `N = /onchain/networks/solana`. Endpoints were probed on 2026-12-06; measured depth and plan notes are in `docs/probe-results.md`.

| Endpoint | Used for | Code |
| --- | --- | --- |
| `N/tokens/{mint}/pools` | Pool list, reserves, volume, FDV, price change, pool age | `collect.ts`, `cg.tokenPools` |
| `N/tokens/{mint}/info` | GT Score, holder count and distribution, developer holding | `collect.ts`, `cg.tokenInfo` |
| `N/tokens/{mint}/top_holders` | Top-10 share (pool and bonding-curve accounts left out and named in the summary); agent tool `get_top_holders` (with PnL details) | `collect.ts`, `agent/tools.ts` |
| `N/tokens/{mint}/holders_chart` | Holder-count history for holder drop/spike events and trend | `collect.ts`, `agent/tools.ts` |
| `N/pools/{pool}` | Buy/sell volume breakdown and locked liquidity | `collect.ts`, `agent/tools.ts` |
| `N/pools/{pool}/trades` | Last-day trades (cursor paging, capped) for large and repeated sells | `collect.ts`, `agent/tools.ts` |
| `N/pools/{pool}/ohlcv/{timeframe}` | Price and volume history for pump and dump, volume spikes, liquidity-drop proxy | `collect.ts`, `agent/tools.ts` |
| `N/wallets/{address}/trades` | Developer sells; agent tool `get_wallet_activity` (what else a wallet dumped) | `collect.ts`, `agent/tools.ts` |
| `N/tokens/multi/{mints}` | Quick check of wallet tokens (batched) | `wallet-scan.ts` |
| `N/tokens/{mint}` | Token overview (price, market cap, FDV, total liquidity) | `token-overview.ts` |
| `N/trending_pools`, `N/new_pools` | Markets page and the calibration cohort | `markets.ts`, `scripts/calibration-snapshot.capture.ts` |
| `/onchain/search/pools` | Name/symbol search with liquidity and mint shown, so lookalike tokens are visible | `search.ts` |

There is no reserve time series in the API, so liquidity-drop events are derived from hourly OHLCV and trades (see `docs/probe-results.md`). Cached results are reused so one analysis costs a bounded number of calls.

**Pool reserves are not taken at face value.** A pool pairing a token with a worthless one priced by its own creator can report billions in reserve and barely trade (USDC's pool list on 2026-12-07 held 19 such pools, $55.5B in total; GRAM / USDC alone $9.9B with 35 trades a day). So:
- the **main pool** (trades, candles, pool details, pool age) is the traded pool with the most liquidity that actually trades, `min(reserve, 24h volume)`, not the largest reserve;
- **total liquidity** counts a pool only when its 24h volume is at least 1% of its reserve, and the signal names what was left out;
- **search** ranks and names tokens the same way, so an impersonator cannot buy the top spot with a spoofed reserve.

Known limit: this raises the cost of faking liquidity (a counted $100K needs about $1K of daily volume), it does not make it impossible. Deep but quiet real pools (for example a large stablecoin pool turning over under 1% a day) are left out too; the app is aimed at long-tail tokens, where that is rare.

## How Solana is used

- **Sign-In With Solana (SIWS).** Account = wallet. The server issues a nonce, the user signs a message, the server verifies the ed25519 signature and sets an httpOnly session cookie (`src/lib/auth/*`). No email or password.
- **Mint and freeze authority.** Read from the mint account via RPC `getAccountInfo` (`src/lib/solana/rpc.ts`). These are the highest-severity instant signals (an open mint authority raises the level). Each open authority is high; two independent highs make Critical, but open mint and freeze authority together count as one finding (the issuer keeps control, as USDC and USDT do on purpose), so on their own they make High.
- **Wallet scan.** RPC `getTokenAccountsByOwner` for SPL Token and Token-2022; zero balances are dropped (there is no dust filter). Each token gets a quick, AI-free check labelled "Quick check"; signals not run are "not checked", and no level is shown without the mint, freeze and liquidity checks. The 210 largest balances are looked up and at most 50 tokens are shown, those with a market first, so airdropped spam cannot push real holdings out. The scan costs no quota.
- **USDC Pro pass.** The user sends USDC to the treasury with a unique reference. The server verifies the transaction on chain (recipient, USDC mint, amount, reference, bound to the signature, replay protection) and grants 30 days of Pro (`src/lib/solana/payment.ts`).
  - **This is a devnet test payment** by default (`SOLANA_PAYMENT_NETWORK=devnet`). Data analysis always runs against mainnet.
  - **Card payment is coming soon** (not implemented).
- **Only Solana is supported.**

## Architecture

```
 CoinGecko onchain API + Solana RPC
              |
        collect.ts  ->  evidence records (E1, E2, ... : source, time, value)
              |
   signals + events (code, deterministic)  ->  RISK LEVEL (code)
              |
   agent (Claude, limited tools, <= 6 calls, cost cap)   [cannot change the level]
              |
   verifier (code): every figure vs cited evidence -> drop + list rejected claims
              |
   report: level, plain summary, 3 key points, incident timeline, findings, trace
```

Around it: cache (report 15 min, per mint), per-mint lock, per-wallet daily quota, global daily LLM budget, per-IP rate limits, KV (Upstash in production, in-memory locally).

Order for a paid analysis (`src/lib/analyze.ts`): cache, per-mint lock, cache re-check, reserve budget, consume quota, collect, signals/events/level, agent, settle budget, verify, cache. If CoinGecko fails for both the pool list and the token info (bad key, outage, rate limit), the analysis stops before the agent with 502, refunds the quota and settles the reservation at 0.

## Limits and safety

- **Explicit start only.** A paid analysis starts only when the user clicks. Opening a token page only reads the cache. **Cached reports are free** (no quota, no budget, no LLM call).
- **Quota per wallet per day:** Free 3, Pro 10. Wallet scan and cached reads do not count.
- **Global daily LLM cap:** `LLM_DAILY_BUDGET_USD` (default 5), reserved before each run and settled from real token usage. Free analyses may use at most 60% of it, so free sign-ins cannot use up what Pro users paid for. When it is used up, the app still returns the code-computed signals and level, says clearly that today's AI capacity is full, and does not consume quota. Each analysis also has a per-analysis cost cap of $0.50 (enforced from token-usage estimates).
- **Cost per analysis:** about $0.01-0.015 on the default Haiku model (measured 2026-12-06 with the feedback round: JUP $0.011, a small token $0.015; Sonnet about 10x and Opus about 20-35x more, see `docs/probe-results.md`). When the verifier rejects claims, the agent gets one feedback round to fix them (one extra API call). Every analysis writes one JSON log line (`"evt":"analysis"`) with `costUsd`, API calls, token totals, tool calls, agent error, kept/rejected claim counts, whether a feedback round ran (`feedback`, `rejectedFirst`), duration and result size; the wallet is shortened.
- **IP rate limits** (per minute) on every API route called from the browser. The cron route is not rate-limited; it requires the `CRON_SECRET` bearer instead.
- **Per-mint lock:** one analysis per mint at a time (lock TTL 300 s, equal to the route's `maxDuration`).
- **Prompt injection.** Token names, pool names and tool results are written by anyone. They are escaped and wrapped as `<untrusted_data>`; the system prompt says it is data, not instructions. The agent cannot change the level, and the verifier drops any claim not backed by evidence: every key point, finding and agent event must cite a figure or an evidence id such as (E7), and every number in the text must match a cited figure. Tests cover a hostile token name.
- **Secrets.** CoinGecko and Anthropic keys are server-only (`server-only` import, no `NEXT_PUBLIC_` secrets). Commits go through gitleaks: the pre-commit hook in `.githooks/` runs it once enabled with `git config core.hooksPath .githooks` (needs `gitleaks` installed); `pnpm secrets` scans the history.
- **Production requirements:** `APP_DOMAIN` (`host[:port]`, no scheme), `SESSION_SECRET` (32 characters or more), both Upstash variables, `SOLANA_RPC_URL` and `ANTHROPIC_API_KEY`. This is enforced: with any of them missing or invalid, every API route answers 503 `misconfigured`, the UI says the site is not fully set up (without naming anything), and the server log names the variables (never their values). The in-memory KV is for local use only.
- **Missing data is shown, not hidden.** Unavailable or not-checked signals are labelled and do not count toward the level.
- **Watchlist limits.** Checked daily (Pro) or when the list is opened (Free), not in real time; one shared check per token per 15 minutes; checks a wallet starts (adding, opening the list, Check now) may fetch at most 10 (Free) or 40 (Pro) different uncached tokens per UTC day, and a full list is refused before any fetch; at most 60 different tokens per cron run; the run continues from where the previous one stopped (a cursor in KV), so with more than 60 watched tokens each is checked every ceil(N/60) days rather than daily, and the Pro page says so. A change is compared between two checks, so something that happened and reverted between them only shows through the timeline events. Each inbox item keeps the records its changes were detected from, as they were at that check (the rows nearest the event, at most 5 per record and 3 records per change, with Solscan links for trades), so it does not depend on a report made at another time; anything cut is counted as not kept. The daily check's index holds Pro wallets only (free sign-ins cannot crowd them out) and is a Redis set, so concurrent adds and removes are atomic.
- **Not financial advice.** The app never says buy, sell or hold; the verifier drops AI sentences that do. The risk level is this project's own, not a CoinGecko rating.

## Attribution

Data by [CoinGecko API](https://www.coingecko.com/en/api).

## License

MIT, see [LICENSE](LICENSE).
