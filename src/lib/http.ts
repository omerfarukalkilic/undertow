import type { ZodType } from 'zod';

export type UpstreamKind = 'plan' | 'not_found' | 'rate_limited' | 'upstream' | 'timeout';

export class UpstreamError extends Error {
  kind: UpstreamKind;
  status?: number;
  constructor(kind: UpstreamKind, message: string, status?: number) {
    super(message);
    this.name = 'UpstreamError';
    this.kind = kind;
    this.status = status;
  }
}

type FetchJsonInit = RequestInit & { schema: ZodType<unknown>; timeoutMs?: number; retries?: number };

const MAX_WAIT_MS = 10_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function waitMs(res: Response | undefined, attempt: number): number {
  const ra = res?.headers.get('retry-after');
  if (ra !== null && ra !== undefined && ra !== '' && Number.isFinite(Number(ra))) {
    return Math.min(Number(ra) * 1000, MAX_WAIT_MS);
  }
  return Math.min(500 * 2 ** attempt, MAX_WAIT_MS);
}

// CoinGecko plan errors: error_code 10005 ("Plan Restricted"), body `{status:{error_code,error_message}}`
// (nesting under `error` also handled). Exact HTTP status for 10005 is not documented, so we match the body.
function looksLikePlanError(body: unknown, status: number): boolean {
  if (status === 429) return false; // rate-limit bodies mention "API plans" too
  if (body === null || typeof body !== 'object') return false;
  const b = body as Record<string, unknown>;
  const s = (b.status ?? (b.error as Record<string, unknown> | undefined)?.status ?? b.error ?? b) as Record<string, unknown> | string;
  const code = typeof s === 'object' && s !== null ? s.error_code : undefined;
  const msg = typeof s === 'string' ? s : typeof s === 'object' && s !== null ? String(s.error_message ?? '') : '';
  return code === 10005 || /plan restricted|not available on your plan/i.test(msg);
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return 'request';
  }
}

export async function fetchJson<T>(url: string, init: Omit<FetchJsonInit, 'schema'> & { schema: ZodType<T> }): Promise<T> {
  const { schema, timeoutMs = 10_000, retries = 2, ...rest } = init;
  const where = pathOf(url);

  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetch(url, { ...rest, signal: ctrl.signal });
    } catch (e) {
      clearTimeout(timer);
      if (ctrl.signal.aborted) throw new UpstreamError('timeout', `Timeout after ${timeoutMs}ms: ${where}`);
      throw new UpstreamError('upstream', `Network error: ${where}${e instanceof Error ? ` (${e.message})` : ''}`);
    }

    try {
      if (res.ok) {
        let body: unknown;
        try {
          body = await res.json();
        } catch {
          throw new UpstreamError('upstream', `Invalid JSON from ${where}`, res.status);
        }
        const parsed = schema.safeParse(body);
        if (!parsed.success) {
          throw new UpstreamError('upstream', `Unexpected response shape from ${where}: ${parsed.error.issues[0]?.path.join('.') ?? ''}`, res.status);
        }
        return parsed.data;
      }

      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < retries) {
        await res.body?.cancel().catch(() => {});
        clearTimeout(timer);
        await sleep(waitMs(res, attempt));
        continue;
      }

      const body: unknown = await res.json().catch(() => undefined);
      if (res.status === 401 || res.status === 403 || looksLikePlanError(body, res.status)) {
        if (looksLikePlanError(body, res.status)) throw new UpstreamError('plan', `Endpoint not available on this plan: ${where}`, res.status);
        throw new UpstreamError('upstream', `Auth error ${res.status}: ${where}`, res.status);
      }
      if (res.status === 404) throw new UpstreamError('not_found', `Not found: ${where}`, 404);
      if (res.status === 429) throw new UpstreamError('rate_limited', `Rate limited: ${where}`, 429);
      throw new UpstreamError('upstream', `HTTP ${res.status}: ${where}`, res.status);
    } finally {
      clearTimeout(timer);
    }
  }
}
