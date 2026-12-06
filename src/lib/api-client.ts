// Browser-side calls to our own /api routes. Every HTTP outcome maps to a named kind so the UI can show a
// distinct message and next step for each (errors are never silent). Types only from server modules.
import type { AnalysisResult } from '@/lib/analyze';
import type { SearchResult } from '@/lib/search';
import type { QuickItem } from '@/lib/wallet-scan';

export type FailureKind = 'unauthorized' | 'quota' | 'rate_limited' | 'in_progress' | 'not_found' | 'upstream' | 'invalid' | 'server' | 'network';
export type Failure = { kind: FailureKind; status?: number };

async function call(url: string, init?: RequestInit): Promise<{ status: number; body: Record<string, unknown> } | Failure> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, credentials: 'same-origin', cache: 'no-store' });
  } catch {
    return { kind: 'network' };
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body };
}

function failure(status: number, body: Record<string, unknown>): Failure {
  switch (status) {
    case 400:
      return { kind: 'invalid', status };
    case 401:
      return { kind: 'unauthorized', status };
    case 404:
      return { kind: 'not_found', status };
    case 409:
      return { kind: 'in_progress', status };
    case 429:
      return { kind: body.error === 'quota_exceeded' ? 'quota' : 'rate_limited', status };
    case 502:
      return { kind: 'upstream', status };
    default:
      return { kind: 'server', status };
  }
}

const isFailure = (r: { status: number } | Failure): r is Failure => 'kind' in r;
const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export async function analyze(mint: string): Promise<{ kind: 'ok'; result: AnalysisResult } | Failure> {
  const r = await call('/api/analyze', post({ mint }));
  if (isFailure(r)) return r;
  return r.status === 200 ? { kind: 'ok', result: r.body as unknown as AnalysisResult } : failure(r.status, r.body);
}

/** Cache-only read (GET): free, no session; never starts an analysis. */
export async function readCached(mint: string): Promise<{ kind: 'ok'; result: AnalysisResult } | { kind: 'not_cached' } | Failure> {
  const r = await call(`/api/analyze?mint=${encodeURIComponent(mint)}`);
  if (isFailure(r)) return r;
  if (r.status === 200) return { kind: 'ok', result: r.body as unknown as AnalysisResult };
  if (r.status === 404 && r.body.error === 'not_cached') return { kind: 'not_cached' };
  return failure(r.status, r.body);
}

export async function search(q: string): Promise<{ kind: 'ok'; results: SearchResult[] } | Failure> {
  const r = await call(`/api/search?q=${encodeURIComponent(q)}`);
  if (isFailure(r)) return r;
  return r.status === 200 ? { kind: 'ok', results: (r.body.results as SearchResult[]) ?? [] } : failure(r.status, r.body);
}

export type ScanResult = { wallet: string; items: QuickItem[]; truncated: boolean };
export async function scan(address: string | null): Promise<({ kind: 'ok' } & ScanResult) | Failure> {
  const r = await call('/api/scan', post(address ? { address } : {}));
  if (isFailure(r)) return r;
  return r.status === 200 ? { kind: 'ok', ...(r.body as unknown as ScanResult) } : failure(r.status, r.body);
}

export async function fetchNonce(): Promise<string | Failure> {
  const r = await call('/api/auth/nonce', { method: 'POST' });
  if (isFailure(r)) return r;
  return r.status === 200 && typeof r.body.nonce === 'string' ? r.body.nonce : failure(r.status, r.body);
}

export async function verifySignIn(input: { message: string; signature: string; address: string }): Promise<{ kind: 'ok'; wallet: string } | Failure> {
  const r = await call('/api/auth/verify', post(input));
  if (isFailure(r)) return r;
  return r.status === 200 ? { kind: 'ok', wallet: String(r.body.wallet) } : failure(r.status, r.body);
}

export async function logout(): Promise<boolean> {
  const r = await call('/api/auth/logout', { method: 'POST' });
  return !isFailure(r) && r.status === 200;
}
