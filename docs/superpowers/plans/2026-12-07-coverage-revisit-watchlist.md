# Coverage, "since you last looked", watchlist — plan

Source: external product review (2026-12-07), user approved all three. Decisions by the user:
critical data = mint/freeze info + pool list; in-app inbox (no Telegram/e-mail); daily Vercel cron;
watchlist Free 3 / Pro 12 tokens, analysis quota unchanged (3/10).

## Global constraints
- No LLM call in anything new: diffs, checks and inbox are code-computed from collect + signals + events.
- Level rules stay in `signals/level.ts`; nothing new may override a level.
- Every change item carries the rule (signal id + summary) and evidence ids, same as the report.
- KV has only get/set/del: per-wallet JSON records, small, with TTL. No push, deploy or Upstash setup in this plan.
- New env `CRON_SECRET` gates only the cron route (503 there when missing); it is not added to the global
  production gate, so the rest of the app keeps working without it.

## Task 1 — data coverage (rated / not rated)
- `signals/coverage.ts`: `coverage(signals, availability)` → `{ checked, total, missing: string[] (labels), rated: boolean }`.
  `rated` is false when `availability.mintInfo` or `availability.pools` is not `ok`/`not_found`-with-meaning
  (error, plan, skipped).
- `AnalysisResult` gains `coverage`. `computeLevel` is unchanged; when not rated the UI shows "Not rated:
  incomplete data" in place of the level badge, and the level is not stored as a baseline (Task 2) or used
  for inbox changes (Task 3). The agent still runs; its prompt says the level is provisional.
- UI: a coverage line next to the level ("11 of 15 checks completed · developer trades, holder history not checked").
- Tests: all signals ok → rated; mintInfo error → not rated; pools error → not rated; missing labels listed.

## Task 2 — "since you last looked"
- `revisit/baseline.ts`: compact `Baseline { at, level, rated, signals: Record<id, {severity, value}>, eventKeys: string[] }`
  from a result. `revisit/diff.ts`: `diffBaselines(prev, cur, events)` → `Change[]`:
  level change (up/down), signal severity change (with old→new and the signal summary as the rule), new events
  after `prev.at` (kind, at, severity, evidence). Ordered: level, worse signals, new events by severity.
- Store `seen:{wallet}:{mint}` = `{ prev?, last }`, TTL 30 days. On a signed-in view (analysis or cached read):
  if `last` is older than 1 hour, `prev = last`; then `last = current`. The card diffs against `prev`, so a
  refresh inside the hour keeps the card.
- UI: card at the top of the report when `prev` exists: "Since you last looked (2 days ago): level Medium → High;
  2 new large sells, the largest 12% of main-pool liquidity". Each line links to its timeline event / evidence
  (scroll + highlight, [E#] opens the record). No change → one quiet line "No meaningful change since …".
- Tests: diff unit tests (level up, severity worse/better, new events only after prev.at, unrated baseline ignored),
  1-hour rotation rule.

## Task 3 — watchlist + daily check + inbox
- `watch/store.ts`: `watch:{wallet}` = `{ mints: [{ mint, name, addedAt }] }`, limit by plan (Free 3, Pro 12);
  `watch:wallets` index (JSON array, re-added on every watchlist read to heal a lost write).
- `watch/check.ts`: `checkMint(mint)` = collect + signals + events + coverage (no LLM) → `Baseline`, cached per mint
  per day (`watchsnap:{mint}:{day}`). `refreshWallet(wallet)` diffs each watched mint against the wallet's
  `seen` record and appends meaningful changes to `inbox:{wallet}` (max 50, TTL 14 days).
  Meaningful (first version, three kinds): level went up; a signal became high/critical; a new large-sell,
  dev-sell or liquidity-drop event.
- Routes: `GET/POST/DELETE /api/watch` (session; add/remove/list with latest status),
  `POST /api/watch/check` (session, "check now", once per mint per 15 min per wallet),
  `GET /api/cron/watch` (Authorization: Bearer CRON_SECRET; Pro wallets, unique mints, concurrency 3,
  max 60 mints per run, logs one JSON line). `vercel.json` cron once a day.
  `POST /api/inbox/feedback` `{ id, useful: boolean }` → logged (`evt:"inbox_feedback"`), the review's success metric.
- Free: watchlist of 3, checked when the watchlist page is opened. Pro: 12, plus the daily cron and the header badge.
- UI: `/watch` page (watched tokens with level/rated state and last check; "Today's changes" list with rule +
  evidence + "useful? yes/no"); "Watch" button on the report; header badge with unread count (Pro).
- Tests: limits per plan, inbox cap/TTL, meaningful filter, cron auth (401 without secret, 503 when unset),
  check-now rate limit, feedback validation.

## Order and size
Task 1 (~half day) → Task 2 (~1 day) → Task 3 (~2 days). Each task committed on its own with tests,
lint, typecheck, build. A data-only smoke (CoinGecko only) after Task 3.

## Known limits (README)
- Daily, not real time. Free is checked only on visit.
- `watch:wallets` index can lose a concurrent write; it heals on the next watchlist read.
- Change detection compares snapshots; anything that happened and reverted between two checks is only seen
  through the timeline events.
