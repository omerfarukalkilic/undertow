import 'server-only';
import type { AnalysisResult } from '@/lib/analyze';
import acr from './acr.json';
import jesus from './jesus.json';
import jup from './jup.json';
import qrbtc from './qrbtc.json';
import vida from './vida.json';

/*
 * Case files: real analyses (real CoinGecko and Solana data, a real agent run, the real verifier), captured with
 * scripts/capture-cases.capture.ts and archived as they came out. The only change: pool baseTokenId/quoteTokenId fields
 * are dropped from evidence values ("solana_<mint>" ids that trip gitleaks; no figure or UI reads them), and in wallet
 * activity rows the key `token` is renamed `mint`, as the tool now names it (same value). Each headline only
 * restates numbers found in that report's own timeline (cases.test.ts checks this) and never calls a token a scam.
 */
export interface CaseFile {
  slug: string;
  headline: string;
  /** an established token shown for contrast */
  reference?: boolean;
  result: AnalysisResult;
}

const asResult = (v: unknown) => v as AnalysisResult;

export const CASES: readonly CaseFile[] = [
  { slug: 'qrbtc', headline: 'The developer wallet sold $201K in 32 trades on launch day; a day later the price fell 99% within 2 hours.', result: asResult(qrbtc) },
  { slug: 'jesus', headline: 'Price rose 1,701% in the pool’s first hours, then fell 92%; holders went from 81 to 6,810 in a day.', result: asResult(jesus) },
  { slug: 'acr', headline: 'Holders went from 6 to 4,390 in 24h while the price rose 232%, then fell 93%.', result: asResult(acr) },
  { slug: 'vida', headline: 'Price rose 119%, then fell 99%; the busiest hour traded 264.1x the 7d hourly median.', result: asResult(vida) },
  { slug: 'jup', headline: 'For contrast, an established token: still rated High; one of its signals: a wallet made 23 sells in 58 minutes.', reference: true, result: asResult(jup) },
];

export function caseBySlug(slug: string): CaseFile | undefined {
  return CASES.find((c) => c.slug === slug);
}
