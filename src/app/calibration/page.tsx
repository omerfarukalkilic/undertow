import type { Metadata } from 'next';
import { LevelBadge, NotRatedBadge } from '@/components/level-badge';
import { CRASH_RATIO, type CalibrationPageData, type Rate, type SignalStats } from '@/lib/calibration';
import { signalLabel } from '@/lib/labels';
import type { RiskLevel, SignalId } from '@/lib/signals/types';
import data from '@/fixtures/calibration.json';

export const metadata: Metadata = { title: 'Are the signals right?' };

const REPO = 'https://github.com/omerfarukalkilic/undertow/blob/main';
const LEVELS = ['Critical', 'High', 'Medium', 'Low', 'Not rated'] as const;
// written by scripts/calibration-outcome.capture.ts with this type; JSON imports widen tuples to number[]
const cal = data as unknown as CalibrationPageData;

const utc = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' UTC' : 'unknown';
const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)}%`);
const ci = (r: Rate) => (r.ci ? `${pct(r.ci[0])} to ${pct(r.ci[1])}` : '–');
const crashCell = (r: Rate) => (r.n ? `${r.crashed} of ${r.n} (${pct(r.rate)})` : '–');

function Level({ level }: { level: (typeof LEVELS)[number] }) {
  return level === 'Not rated' ? <NotRatedBadge size="sm" /> : <LevelBadge level={level as RiskLevel} size="sm" />;
}

function LevelTable() {
  const r = cal.report;
  return (
    <div className="markets-scroll">
      <table className="markets-table calibration-table">
        <caption className="sr-only">Tokens by day-0 level{r ? ', with the share that crashed within a week' : ''}</caption>
        <thead>
          <tr>
            <th scope="col">Day-0 level</th>
            <th scope="col" className="num">Recorded</th>
            {r && (
              <>
                <th scope="col" className="num">Crashed</th>
                <th scope="col" className="num">95% interval</th>
                <th scope="col" className="num">Price hit 10% at some hour</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {LEVELS.map((l) => (
            <tr key={l}>
              <th scope="row">
                <Level level={l} />
              </th>
              <td className="num" data-label="Recorded">{cal.byLevel[l] ?? 0}</td>
              {r && (
                <>
                  <td className="num" data-label="Crashed">{crashCell(r.primary.byLevel[l])}</td>
                  <td className="num" data-label="95% interval">{ci(r.primary.byLevel[l])}</td>
                  <td className="num" data-label="Price hit 10% at some hour">{crashCell(r.anyTime.byLevel[l])}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const byLift = (a: SignalStats, b: SignalStats) => (b.lift ?? -1) - (a.lift ?? -1) || b.fired.n - a.fired.n;

function SignalTable({ signals }: { signals: SignalStats[] }) {
  return (
    <div className="markets-scroll">
      <table className="markets-table calibration-table">
        <caption className="sr-only">Crash rate for each signal when it fired and when it was quiet</caption>
        <thead>
          <tr>
            <th scope="col">Signal</th>
            <th scope="col" className="num">Crashed when fired</th>
            <th scope="col" className="num">95% interval</th>
            <th scope="col" className="num">Crashed when quiet</th>
            <th scope="col" className="num">Lift</th>
            <th scope="col" className="num">Crashes it flagged</th>
            <th scope="col" className="num">Not checked</th>
          </tr>
        </thead>
        <tbody>
          {[...signals].sort(byLift).map((s) => (
            <tr key={s.id}>
              <th scope="row">{signalLabel(s.id as SignalId).label}</th>
              <td className="num" data-label="Crashed when fired">{crashCell(s.fired)}</td>
              <td className="num" data-label="95% interval">{ci(s.fired)}</td>
              <td className="num" data-label="Crashed when quiet">{crashCell(s.quiet)}</td>
              <td className="num" data-label="Lift">{s.lift === null ? '–' : `${s.lift.toFixed(1)}×`}</td>
              <td className="num" data-label="Crashes it flagged">{pct(s.recall)}</td>
              <td className="num" data-label="Not checked">{s.notChecked}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function CalibrationPage() {
  const r = cal.report;
  const excluded = r ? Object.entries(r.primary.excluded) : [];
  return (
    <div className="space-y-10 calibration-page">
      <div className="space-y-3">
        <h1 className="page-title">Are the signals right?</h1>
        <p className="page-lead">
          On {utc(cal.snapshotAt)} Undertow recorded the code signals and level of {cal.total} Solana tokens and committed them to git, before
          anything had happened to them. A week later it checks which ones crashed. If the levels mean something, Critical tokens should crash
          more often than the rest.
        </p>
        <p className="calibration-status" data-state={r ? 'measured' : 'pending'}>
          {r ? (
            <>
              Measured on <strong>{utc(r.at)}</strong>: {r.primary.measured} tokens measured, {r.primary.base.crashed} crashed ({pct(r.primary.base.rate)}
              ).
            </>
          ) : (
            <>
              Measurement due <strong>{utc(cal.dueAt)}</strong>, a week after the last record. Until then this page shows only what was recorded on
              day 0.
            </>
          )}
        </p>
      </div>

      <section aria-labelledby="levels-h" className="space-y-3">
        <h2 id="levels-h" className="text-xl font-semibold">
          By level
        </h2>
        <p className="page-lead page-lead-sm">
          {cal.bySource.new} tokens from the newest pools and {cal.bySource.trending} from trending pools.
          {cal.byLevel.Low === 0 && ' None was rated Low on day 0, so this cohort cannot say how often Low-rated tokens crash.'}
        </p>
        <LevelTable />
        {r && (
          <p className="text-sm text-muted">
            All measured tokens: {crashCell(r.primary.base)}, 95% interval {ci(r.primary.base)}.
            {excluded.length > 0 && ` Not measured: ${excluded.map(([k, n]) => `${n} (${k.replaceAll('_', ' ')})`).join(', ')}.`}
          </p>
        )}
      </section>

      {r && (
        <section aria-labelledby="signals-h" className="space-y-3">
          <h2 id="signals-h" className="text-xl font-semibold">
            By signal
          </h2>
          <p className="page-lead page-lead-sm">
            Fired means the signal was checked and rated medium or above; quiet means checked and rated low or none. Lift is the crash rate when
            fired divided by the crash rate when quiet: above 1 means the signal raised the odds. &ldquo;Crashes it flagged&rdquo; is the share of
            crashed tokens on which it fired.
          </p>
          <SignalTable signals={r.primary.signals} />
        </section>
      )}

      <section aria-labelledby="method-h" className="space-y-3 calibration-method">
        <h2 id="method-h" className="text-xl font-semibold">
          How it is measured
        </h2>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Crashed</strong> means, a week later: CoinGecko lists no pool for the token, or its price or its traded liquidity is at or below{' '}
            {Math.round(CRASH_RATIO * 100)}% of the day-0 value. Most crashes are liquidity that left the pool.
          </li>
          <li>
            <strong>Price hit 10% at some hour</strong> is a separate, second measure, not part of Crashed: the hourly low of the day-0 pool was at or
            below {Math.round(CRASH_RATIO * 100)}% of the day-0 price at some hour in between. It only looks at price, and a token without hourly
            candles counts as not hit, so it is a lower bound.
          </li>
          <li>The definitions were written and committed with the day-0 record, before any outcome existed, and are not changed afterwards.</li>
          <li>A token whose outcome could not be measured is left out and counted, never counted as survived.</li>
          <li>Intervals are 95% Wilson intervals. A crash is a price and liquidity fact, not a claim that anyone did anything wrong.</li>
          <li>
            One week and one cohort is a first measurement, not proof. New tokens crash often, so read lift together with the crash rate. New pools
            had no holder data on day 0, so their holder signals count as not checked.
          </li>
        </ul>
        <p className="text-sm text-muted">
          Method:{' '}
          <a className="text-accent underline underline-offset-2" href={`${REPO}/calibration/METHOD.md`}>
            calibration/METHOD.md
          </a>
          {' · '}Day-0 record:{' '}
          <a className="text-accent underline underline-offset-2" href={`${REPO}/calibration/2026-12-07/RUN.md`}>
            calibration/2026-12-07
          </a>
        </p>
      </section>
    </div>
  );
}
