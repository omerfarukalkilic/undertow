// Calibration day 0: record code signals for a cohort of new and trending Solana tokens (calibration/METHOD.md).
// Real CoinGecko and Solana RPC calls (about 10 per token), no AI. See vitest.capture.config.mts.
// Run: CAL_DIR=calibration/2026-12-07 node --env-file-if-exists=.env.local node_modules/vitest/vitest.mjs run \
//        -c vitest.capture.config.mts scripts/calibration-snapshot.capture.ts
// Resumable: tokens already in snapshot.json are not collected again.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { computeSignals } from '@/lib/analyze';
import { type CohortEntry, type CohortSource, METHOD_VERSION, selectCohort, type SnapshotRecord, toSignalRecords } from '@/lib/calibration';
import { cg } from '@/lib/coingecko/client';
import type { Pool } from '@/lib/coingecko/schemas';
import { countedLiquidity, pickTopPool } from '@/lib/coingecko/top-pool';
import { mapLimit } from '@/lib/map-limit';
import { checkCoverage } from '@/lib/report-state';
import { QUOTE_MINTS } from '@/lib/search';

const DIR = process.env.CAL_DIR ?? `calibration/${new Date().toISOString().slice(0, 10)}`;
const PER_SOURCE = Number(process.env.CAL_PER_SOURCE ?? 150);
const CONCURRENCY = Number(process.env.CAL_CONCURRENCY ?? 2);

async function lists(): Promise<Array<{ source: CohortSource; pools: Pool[] }>> {
  const out: Array<{ source: CohortSource; pools: Pool[] }> = [];
  const pages = async (source: CohortSource, n: number, fetch: (p: number) => Promise<Pool[]>) => {
    for (let p = 1; p <= n; p++) {
      try {
        out.push({ source, pools: await fetch(p) });
      } catch (err) {
        console.log(`list ${source} page ${p} failed: ${(err as Error).message}`);
      }
    }
  };
  await pages('new', 10, (p) => cg.newPools(p));
  await pages('trending', 10, (p) => cg.trendingPools(p));
  return out;
}

async function record(e: CohortEntry): Promise<SnapshotRecord> {
  const at = new Date().toISOString();
  try {
    const { snapshot, signals, level } = await computeSignals(e.mint);
    const close = snapshot.ohlcvHour?.items[0]?.close;
    return {
      ...e,
      at,
      level,
      rated: checkCoverage(signals).rated,
      priceUsd: typeof close === 'number' && close > 0 ? close : null,
      liquidityUsd: snapshot.pools.length ? countedLiquidity(snapshot.pools).usd : null,
      // the same pool collect read candles and trades from
      topPool: pickTopPool(snapshot.pools)?.address ?? null,
      signals: toSignalRecords(signals),
    };
  } catch (err) {
    return { ...e, at, error: (err as Error).message.slice(0, 200) };
  }
}

it('calibration snapshot', async () => {
  mkdirSync(DIR, { recursive: true });
  const snapPath = `${DIR}/snapshot.json`;
  const cohortPath = `${DIR}/cohort.json`;
  let cohort: CohortEntry[];
  if (existsSync(cohortPath)) cohort = JSON.parse(readFileSync(cohortPath, 'utf8')).cohort;
  else {
    cohort = selectCohort(await lists(), QUOTE_MINTS, PER_SOURCE);
    writeFileSync(cohortPath, JSON.stringify({ methodVersion: METHOD_VERSION, at: new Date().toISOString(), cohort }, null, 1) + '\n');
  }
  const done = new Map<string, SnapshotRecord>(existsSync(snapPath) ? JSON.parse(readFileSync(snapPath, 'utf8')).records.map((r: SnapshotRecord) => [r.mint, r]) : []);
  const save = () =>
    writeFileSync(snapPath, JSON.stringify({ methodVersion: METHOD_VERSION, records: [...done.values()].sort((a, b) => a.mint.localeCompare(b.mint)) }, null, 1) + '\n');

  const todo = cohort.filter((e) => !done.get(e.mint) || done.get(e.mint)!.error);
  console.log(`cohort ${cohort.length}, to collect ${todo.length}`);
  let n = 0;
  await mapLimit(todo, CONCURRENCY, async (e) => {
    const r = await record(e);
    done.set(e.mint, r);
    if (++n % 20 === 0) {
      save();
      console.log(`${n}/${todo.length}`);
    }
  });
  save();
  const rs = [...done.values()];
  const levels: Record<string, number> = {};
  for (const r of rs) if (!r.error) levels[r.rated ? r.level! : 'Not rated'] = (levels[r.rated ? r.level! : 'Not rated'] ?? 0) + 1;
  console.log(JSON.stringify({ records: rs.length, failed: rs.filter((r) => r.error).length, noPrice: rs.filter((r) => !r.error && !r.priceUsd).length, levels }));
});
