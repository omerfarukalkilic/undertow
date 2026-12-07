import 'server-only';
import { configProblems, getEnv, type ConfigScope } from '@/lib/env';
import { getKV } from '@/lib/store/kv';
import { rateLimitIp } from '@/lib/store/limits';

// Shared guards for the /api/auth/* route handlers.

let warnedMissingDomain = false;

/**
 * APP_DOMAIN when set. Outside production, falls back to the request Host header.
 * In production a missing APP_DOMAIN fails closed ('misconfigured'): Host is client-controlled.
 */
export function expectedDomain(req: Request): string | null | 'misconfigured' {
  const d = getEnv().APP_DOMAIN;
  if (d) return d;
  if (process.env.NODE_ENV === 'production') {
    if (!warnedMissingDomain) {
      warnedMissingDomain = true;
      console.error('APP_DOMAIN is not set: auth routes are disabled in production');
    }
    return 'misconfigured';
  }
  return req.headers.get('host');
}

const MAX_IP_LEN = 64;

/**
 * Client IP for rate-limit keys. The left-most x-forwarded-for entry is client-controlled,
 * so it is never used: prefer the Vercel edge header, then x-real-ip, then the RIGHT-most
 * x-forwarded-for entry (the hop our proxy appended). Trimmed and capped for use in a KV key.
 */
export function clientIp(req: Request): string {
  const h = req.headers;
  const candidates = [
    h.get('x-vercel-forwarded-for')?.split(',')[0],
    h.get('x-real-ip'),
    h.get('x-forwarded-for')?.split(',').at(-1),
  ];
  for (const c of candidates) {
    const v = c?.trim();
    if (v) return v.slice(0, MAX_IP_LEN);
  }
  return 'unknown';
}

/** CSRF: an Origin header, when present, must be this app's origin. */
export function originAllowed(req: Request, domain: string): boolean {
  const origin = req.headers.get('origin');
  if (origin === null) return true;
  if (origin === `https://${domain}`) return true;
  return process.env.NODE_ENV !== 'production' && origin === `http://${domain}`;
}

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

const misconfigured = () => json({ error: 'misconfigured' }, 503);
const loggedProblems = new Set<string>();

/** 503 'misconfigured' when a required variable is missing or invalid; logs the variable names (never values) once. */
function configGate(scope: ConfigScope): Response | null {
  const names = configProblems(scope);
  if (names.length === 0) return null;
  const key = names.join(', ');
  if (!loggedProblems.has(key)) {
    loggedProblems.add(key);
    console.error(`[config] missing or invalid environment variables: ${key}`);
  }
  return misconfigured();
}

/**
 * Config gate + Origin + per-IP rate limit. Returns an error Response to send, or the expected domain.
 * `scope: 'session'` for routes that read or write the session cookie (they need SESSION_SECRET everywhere).
 */
export async function guard(
  req: Request,
  bucket: string,
  limit: number,
  scope: ConfigScope = 'public',
): Promise<{ error: Response } | { domain: string }> {
  const gated = configGate(scope);
  if (gated) return { error: gated };
  const domain = expectedDomain(req);
  if (domain === 'misconfigured') return { error: misconfigured() };
  if (!domain) return { error: json({ error: 'bad request' }, 400) };
  if (!originAllowed(req, domain)) return { error: json({ error: 'forbidden' }, 403) };
  if (!(await rateLimitIp(getKV(), `${bucket}:${clientIp(req)}`, limit, 60))) {
    return { error: json({ error: 'too many requests' }, 429) };
  }
  return { domain };
}
