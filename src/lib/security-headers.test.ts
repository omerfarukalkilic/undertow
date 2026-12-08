import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config';
import { contentSecurityPolicy, PUBLIC_SOLANA_RPC, securityHeaders } from './security-headers';

describe('security headers', () => {
  it('every route gets CSP (no framing, no plugins), nosniff, referrer policy and HSTS in production', async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((r) => r.source === '/:path*');
    const keys = all!.headers.map((h) => h.key);
    expect(keys).toEqual(expect.arrayContaining(['Content-Security-Policy', 'X-Content-Type-Options', 'Referrer-Policy', 'X-Frame-Options']));
    const csp = contentSecurityPolicy(false);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain('unsafe-eval');
    expect(securityHeaders(false).map((h) => h.key)).toContain('Strict-Transport-Security');
  });

  it('the browser may reach the public Solana RPC the payment page uses', () => {
    const connect = contentSecurityPolicy(false).split('; ').find((d) => d.startsWith('connect-src'))!;
    for (const url of Object.values(PUBLIC_SOLANA_RPC)) expect(connect).toContain(url);
  });
});
