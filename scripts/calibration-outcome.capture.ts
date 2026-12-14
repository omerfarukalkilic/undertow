// Calibration day 7: measure what happened to each token in a snapshot, then write outcome.json and report.json.
// Real CoinGecko calls (about 3 per token), no AI. Definitions: calibration/METHOD.md.
// Run: CAL_DIR=calibration/2026-12-07 node --env-file-if-exists=.env.local node_modules/vitest/vitest.mjs run \
//        -c vitest.capture.config.mts scripts/calibration-outcome.capture.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { type CalibrationPageData, classifyOutcome, dayZero, type Joined, METHOD_VERSION, outcomeDueAt, type OutcomeInput, type SnapshotRecord, summarize } from '@/lib/calibration';
import { cg } from '@/lib/coingecko/client';
import { countedLiquidity } from '@/lib/coingecko/top-pool';
import { UpstreamError } from '@/lib/http';
import { mapLimit } from '@/lib/map-limit';

const DIR = process.env.CAL_DIR;
const CONCURRENCY = Number(process.env.CAL_CONCURRENCY) || 4;
const HOUR = 3_600_000;

const settled = async <T,>(p: Promise<T>): Promise<{ ok: true; v: T } | { ok: false; notFound: boolean; msg: string }> => {
  try {
    return { ok: true, v: await p };
  } catch (err) {
    return { ok: false, notFound: err instanceof UpstreamError && err.kind === 'not_found', msg: (err as Error).message };
  }
};

async function measure(s: SnapshotRecord, now: number): Promise<OutcomeInput & { errors: string[] }> {
  const hours = Math.min(1000, Math.ceil((now - Date.parse(s.at)) / HOUR) + 2);
  const [pools, summary, candles] = await Promise.all([
    settled(cg.tokenPools(s.mint)),
    settled(cg.tokenSummary(s.mint)),
    s.topPool ? settled(cg.poolOhlcv(s.topPool, 'hour', hours, s.mint)) : Promise.resolve(null),
  ]);
  const errors = [pools, summary, candles].flatMap((r) => (r && !r.ok && !r.notFound ? [r.msg] : []));
  const noPools = (pools.ok && pools.v.length === 0) || (!pools.ok && pools.notFound);
  const since = Date.parse(s.at);
  const after = candles?.ok ? candles.v.filter((c) => c.t >= since && c.low > 0) : [];
  const latest = candles?.ok ? [...candles.v].sort((a, b) => b.t - a.t)[0]?.close ?? null : null;
  return {
    noPools,
    priceUsd: (summary.ok ? summary.v.priceUsd : null) ?? (latest && latest > 0 ? latest : null),
    liquidityUsd: pools.ok && pools.v.length ? countedLiquidity(pools.v).usd : null,
    minPriceUsd: after.length ? Math.min(...after.map((c) => c.low)) : null,
    errors,
  };
}

it('calibration outcome', async () => {
  if (!DIR) throw new Error('set CAL_DIR');
  const { records } = JSON.parse(readFileSync(`${DIR}/snapshot.json`, 'utf8')) as { records: SnapshotRecord[] };
  const now = Date.now();
  const at = new Date(now).toISOString();
  // a week means a week for every token: measuring earlier would change the method after the snapshot was committed
  const due = outcomeDueAt(records);
  if (!due || now < Date.parse(due)) throw new Error(`too early: the outcome may be measured from ${due ?? '(no record times)'}, now is ${at}`);
  const res = await mapLimit(records, CONCURRENCY, async (s) => {
    if (s.error) return { mint: s.mint, input: null, outcome: { status: 'unknown' as const, reason: 'snapshot_failed' } };
    const input = await measure(s, now);
    // a source that failed (not "not found") makes the result unreliable: count it as unknown, never as survived
    const outcome = input.errors.length ? { status: 'unknown' as const, reason: 'outcome_fetch_failed' } : classifyOutcome(s, input);
    return { mint: s.mint, input, outcome };
  });
  const rows = res.map((r, i) => (r.status === 'fulfilled' ? r.value : { mint: records[i].mint, input: null, outcome: { status: 'unknown' as const, reason: 'outcome_fetch_failed' } }));
  writeFileSync(`${DIR}/outcome.json`, JSON.stringify({ methodVersion: METHOD_VERSION, at, rows }, null, 1) + '\n');

  const joined: Joined[] = records.map((snap, i) => ({ snap, outcome: rows[i].outcome }));
  const report = { at, snapshotAt: records[0]?.at ?? null, primary: summarize(joined, 'primary'), anyTime: summarize(joined, 'anyTime') };
  writeFileSync(`${DIR}/report.json`, JSON.stringify(report, null, 1) + '\n');
  // the /calibration page reads this small file, not the 0.9 MB snapshot
  const page: CalibrationPageData = { ...dayZero(records), report: { at, primary: report.primary, anyTime: report.anyTime } };
  writeFileSync('src/fixtures/calibration.json', JSON.stringify(page, null, 1) + '\n');
  console.log(JSON.stringify({ measured: report.primary.measured, excluded: report.primary.excluded, base: report.primary.base, byLevel: report.primary.byLevel }));
});
