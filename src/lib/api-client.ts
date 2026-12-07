// Browser-side calls to our own /api routes. Every HTTP outcome maps to a named kind so the UI can show a
// distinct message and next step for each (errors are never silent). Types only from server modules.
import type { AskAnswer } from '@/lib/agent/ask';
import type { AnalysisResult } from '@/lib/analyze';
import type { SearchResult } from '@/lib/search';
import type { PaymentError, PaymentIntent } from '@/lib/solana/payment';
import type { QuickItem } from '@/lib/wallet-scan';
import type { WatchView } from '@/lib/watch/api';

export type FailureKind =
  | 'unauthorized'
  | 'quota'
  | 'rate_limited'
  | 'in_progress'
  | 'not_found'
  | 'upstream'
  | 'invalid'
  | 'misconfigured'
  | 'server'
  | 'network';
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
    case 503:
      // the deployment is missing a required setting (the server logs which one)
      return { kind: body.error === 'misconfigured' ? 'misconfigured' : 'server', status };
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

export type AskTarget = { mint: string } | { case: string };
/** One question about an existing report (sign-in required; counts against the daily question quota). */
export async function askReport(
  target: AskTarget,
  question: string,
): Promise<{ kind: 'ok'; answer: AskAnswer; quota: { used: number; limit: number } } | { kind: 'budget' } | Failure> {
  const r = await call('/api/ask', post({ ...target, question }));
  if (isFailure(r)) return r;
  if (r.status === 200) return { kind: 'ok', answer: r.body.answer as AskAnswer, quota: r.body.quota as { used: number; limit: number } };
  if (r.status === 503 && r.body.error === 'budget_exhausted') return { kind: 'budget' };
  return failure(r.status, r.body);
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

export type SessionInfo = { wallet: string; plan: 'free' | 'pro'; proUntil?: string; limit: number; unread?: number; watching?: string[] };

/** The server's view of the session (cookie): wallet, plan, daily limit. 401 maps to 'unauthorized'. */
export async function fetchSession(): Promise<{ kind: 'ok'; session: SessionInfo } | Failure> {
  const r = await call('/api/session');
  if (isFailure(r)) return r;
  return r.status === 200 && typeof r.body.wallet === 'string' ? { kind: 'ok', session: r.body as unknown as SessionInfo } : failure(r.status, r.body);
}

export type { PaymentError, PaymentIntent };
type Unavailable = { kind: 'payments_unavailable' };
const unavailable = (r: { status: number; body: Record<string, unknown> }) => r.status === 503 && r.body.error === 'payments_unavailable';

export async function proIntent(): Promise<{ kind: 'ok'; intent: PaymentIntent } | Unavailable | Failure> {
  const r = await call('/api/pro/intent', { method: 'POST' });
  if (isFailure(r)) return r;
  if (r.status === 200) return { kind: 'ok', intent: r.body as unknown as PaymentIntent };
  return unavailable(r) ? { kind: 'payments_unavailable' } : failure(r.status, r.body);
}

/** 'rejected' carries the server's verdict code; not_found means "not visible yet" and is worth retrying. */
export async function proConfirm(
  signature: string,
): Promise<{ kind: 'ok'; proUntil: string } | { kind: 'rejected'; error: PaymentError } | Unavailable | Failure> {
  const r = await call('/api/pro/confirm', post({ signature }));
  if (isFailure(r)) return r;
  if (r.status === 200 && typeof r.body.proUntil === 'string') return { kind: 'ok', proUntil: r.body.proUntil };
  if ([404, 409, 422].includes(r.status) && typeof r.body.error === 'string') return { kind: 'rejected', error: r.body.error as PaymentError };
  if (r.status === 503 && r.body.error === 'busy') return { kind: 'rejected', error: 'busy' };
  return unavailable(r) ? { kind: 'payments_unavailable' } : failure(r.status, r.body);
}

export type { WatchView };
export async function fetchWatch(): Promise<{ kind: 'ok'; view: WatchView } | Failure> {
  const r = await call('/api/watch');
  if (isFailure(r)) return r;
  return r.status === 200 ? { kind: 'ok', view: r.body as unknown as WatchView } : failure(r.status, r.body);
}

/** Watch or unwatch a token. 'limit' when the plan's watchlist is full. */
export async function setWatched(mint: string, on: boolean): Promise<{ kind: 'ok'; watching: string[] } | { kind: 'limit'; limit: number } | Failure> {
  const r = await call('/api/watch', { ...post({ mint }), method: on ? 'POST' : 'DELETE' });
  if (isFailure(r)) return r;
  if (r.status === 200) return { kind: 'ok', watching: r.body.watching as string[] };
  if (r.status === 403 && r.body.error === 'limit') return { kind: 'limit', limit: Number(r.body.limit) };
  return failure(r.status, r.body);
}

export async function checkNow(mint: string): Promise<{ kind: 'ok'; notified: number } | Failure> {
  const r = await call('/api/watch/check', post({ mint }));
  if (isFailure(r)) return r;
  if (r.status === 429 && r.body.error === 'daily_limit') return { kind: 'quota', status: 429 };
  return r.status === 200 ? { kind: 'ok', notified: Number(r.body.notified) } : failure(r.status, r.body);
}

export async function sendInboxFeedback(id: string, useful: boolean): Promise<boolean> {
  const r = await call('/api/inbox/feedback', post({ id, useful }));
  return !isFailure(r) && r.status === 200;
}
