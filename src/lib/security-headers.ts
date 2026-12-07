/*
 * Response headers for every page and API route (next.config.ts headers()). A CSP without nonces, as in the
 * Next.js guide: scripts and styles from this origin only (inline allowed for Next's own bootstrap), no framing,
 * no plugins. The browser itself talks only to this app and, while paying, to the public Solana RPC; wallets are
 * browser extensions (Wallet Standard) and need no network access from the page.
 */
export const PUBLIC_SOLANA_RPC = { devnet: 'https://api.devnet.solana.com', mainnet: 'https://api.mainnet-beta.solana.com' } as const;

/** Token icons on the Markets list come from CoinGecko's two image hosts only (lib/markets.ts drops any other URL). */
export const TOKEN_IMAGE_HOSTS = ['coin-images.coingecko.com', 'assets.geckoterminal.com'] as const;

export function contentSecurityPolicy(isDev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data: ${TOKEN_IMAGE_HOSTS.map((h) => `https://${h}`).join(' ')}`,
    "font-src 'self'",
    `connect-src 'self' ${PUBLIC_SOLANA_RPC.devnet} ${PUBLIC_SOLANA_RPC.mainnet}${isDev ? ' ws: wss:' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}

export function securityHeaders(isDev: boolean): Array<{ key: string; value: string }> {
  return [
    { key: 'Content-Security-Policy', value: contentSecurityPolicy(isDev) },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
    ...(isDev ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' }]),
  ];
}
