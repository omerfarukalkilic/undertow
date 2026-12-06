import 'server-only';
import { getEnv } from '@/lib/env';
import { getKV } from '@/lib/store/kv';
import { rateLimitIp } from '@/lib/store/limits';

// Shared guards for the /api/auth/* route handlers.

/** APP_DOMAIN when set (required in production), else the request Host header. */
export function expectedDomain(req: Request): string | null {
  return getEnv().APP_DOMAIN ?? req.headers.get('host');
}

export function clientIp(req: Request): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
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

/**
 * Origin + per-IP rate limit. Returns an error Response to send, or the expected domain.
 */
export async function guard(
  req: Request,
  bucket: string,
  limit: number,
): Promise<{ error: Response } | { domain: string }> {
  const domain = expectedDomain(req);
  if (!domain) return { error: json({ error: 'bad request' }, 400) };
  if (!originAllowed(req, domain)) return { error: json({ error: 'forbidden' }, 403) };
  if (!(await rateLimitIp(getKV(), `${bucket}:${clientIp(req)}`, limit, 60))) {
    return { error: json({ error: 'too many requests' }, 429) };
  }
  return { domain };
}
