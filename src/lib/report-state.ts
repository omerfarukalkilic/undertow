// Pure helpers for the report UI. Isomorphic: no server imports.
import type { AnalysisResult } from '@/lib/analyze';
import { signalLabel } from '@/lib/labels';
import type { Signal } from '@/lib/signals/types';

/** How long an ai_unavailable result is served from cache before a new run can start (server uses the same value). */
export const AI_RETRY_COOLDOWN_MS = 60_000;

const AUTHORITY = ['mint_authority', 'freeze_authority'] as const;

/** Signals without which the level is not given: an open mint/freeze authority or a missing market would change it most. */
const CRITICAL = [...AUTHORITY, 'liquidity'] as const;

export interface Coverage {
  checked: number;
  total: number;
  authorityMissing: boolean;
  /** false when a CRITICAL signal could not be checked: the UI shows "Not rated" instead of a level */
  rated: boolean;
  /** labels of the signals that could not be checked, in signal order */
  missing: string[];
  /** labels of the CRITICAL signals among them */
  criticalMissing: string[];
}

/** "Based on X of Y checks": the level only uses ok signals, so say how many there were and which are missing. */
export function checkCoverage(signals: readonly Pick<Signal, 'id' | 'status'>[]): Coverage {
  const ok = (id: string) => signals.some((s) => s.id === id && s.status === 'ok');
  return {
    checked: signals.filter((s) => s.status === 'ok').length,
    total: signals.length,
    authorityMissing: AUTHORITY.some((id) => !ok(id)),
    rated: CRITICAL.every(ok),
    missing: signals.filter((s) => s.status !== 'ok').map((s) => signalLabel(s.id).label),
    criticalMissing: CRITICAL.filter((id) => !ok(id)).map((id) => signalLabel(id).label),
  };
}

/** When a cached agent failure may be re-run (epoch ms), or null when there is nothing to retry. */
export function retryAvailableAt(r: Pick<AnalysisResult, 'report' | 'generatedAt'> & { reportError?: AnalysisResult['reportError'] }): number | null {
  if (r.report || r.reportError !== 'ai_unavailable') return null;
  const t = Date.parse(r.generatedAt);
  return Number.isNaN(t) ? null : t + AI_RETRY_COOLDOWN_MS;
}
