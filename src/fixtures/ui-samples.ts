// Dev-only UI fixtures (Task 13). Never imported by production pages; /dev/report 404s in production builds.
//
// analysis-jup.json: produced by running the real pipeline (collectTokenData -> signals -> events -> verifyReport ->
// analyzeToken) over Task 12's sanitized JUP test fixtures (tests/fixtures/jup.*), with now = 2026-12-06T13:00Z,
// holders_chart answering "Plan Restricted" (so holder signals show as unavailable), and a scripted agent draft
// (3 key points, 3 findings, 1 agent event; 2 of them are rejected by the real verifier). Lists longer than 12
// items in evidence values were trimmed for size and say so in place; pool baseTokenId/quoteTokenId fields were
// removed (placeholder ids that trip gitleaks' generic-api-key rule; no derived figure cites them).
import type { ScanResult } from '@/lib/api-client';
import type { AnalysisResult } from '@/lib/analyze';
import type { SearchResult } from '@/lib/search';
import analysisJup from './analysis-jup.json';

export const ANALYSIS_JUP = analysisJup as unknown as AnalysisResult;

/** Same report as the AI budget ran out: no report, no trace, no agent events. */
export const ANALYSIS_NO_AI: AnalysisResult = {
  ...ANALYSIS_JUP,
  report: null,
  reportError: 'budget_exhausted',
  trace: [],
  timeline: ANALYSIS_JUP.timeline.filter((e) => e.origin === 'code'),
};

/** tests/fixtures/search.pools.json grouped by base token the way searchTokens does (placeholder mints). */
export const SEARCH_BONK: { q: string; results: SearchResult[] } = {
  q: 'bonk',
  results: [
    { mint: 'MINT_017', name: 'Bonk', symbol: 'Bonk', liquidityUsd: 1749191.65, poolCount: 1 },
    { mint: 'MINT_012', name: 'Bonk', symbol: 'BONK', liquidityUsd: 679806.92, poolCount: 15 },
    { mint: 'MINT_016', name: 'BERN', symbol: 'BERN', liquidityUsd: 250501.47, poolCount: 1 },
    { mint: 'MINT_015', name: 'SAVIOUR', symbol: 'SAVIOUR', liquidityUsd: 155476.35, poolCount: 1 },
    { mint: 'MINT_014', name: 'LetsBONK', symbol: 'LetsBONK', liquidityUsd: 83244.86, poolCount: 1 },
    { mint: 'MINT_013', name: 'BONKAI', symbol: 'BONKAI', liquidityUsd: 34244.57, poolCount: 1 },
  ],
};

/** One item per quick-check outcome shape (values illustrative, labelled as a sample on the dev page). */
export const SCAN_SAMPLE: ScanResult = {
  wallet: 'WALLET_001',
  truncated: false,
  items: [
    {
      mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      uiAmount: 1520.5,
      name: 'Jupiter',
      symbol: 'JUP',
      level: 'Medium',
      checked: ['mint_authority', 'freeze_authority', 'top10_share', 'liquidity'],
      notChecked: ['vol_liq_ratio', 'buy_sell_imbalance', 'holder_trend', 'lp_locked'],
      unavailable: [],
      noMarketData: false,
      authority: { mint: 'revoked', freeze: 'revoked' },
    },
    {
      mint: 'MINT_012',
      uiAmount: 2500000,
      name: 'Bonk',
      symbol: 'BONK',
      level: null,
      checked: ['top10_share', 'liquidity'],
      notChecked: ['vol_liq_ratio'],
      unavailable: ['mint_authority', 'freeze_authority'],
      noMarketData: false,
      authority: { mint: 'unknown', freeze: 'unknown' },
      partial: true,
    },
    {
      mint: 'MINT_099',
      uiAmount: 1000,
      level: null,
      checked: [],
      notChecked: [],
      unavailable: [],
      noMarketData: true,
      authority: { mint: 'open', freeze: 'open' },
    },
    { mint: 'MINT_098', uiAmount: 3, level: null, checked: [], notChecked: [], unavailable: [], noMarketData: false, authority: { mint: 'unknown', freeze: 'unknown' }, error: true },
  ],
};
