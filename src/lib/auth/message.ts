// Sign-In With Solana message template. Isomorphic (no server-only) so the client can
// build the exact bytes the wallet signs; the server parses with the same template.

export type SignInFields = { domain: string; address: string; nonce: string; issuedAt: string };

const STATEMENT = 'Sign in to Token Risk Agent. This request costs nothing and does not move funds.';

export function buildSignInMessage({ domain, address, nonce, issuedAt }: SignInFields): string {
  return [
    `${domain} wants you to sign in with your Solana account:`,
    address,
    '',
    STATEMENT,
    '',
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
  ].join('\n');
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Anchored over the whole string, no `m` flag: `$` matches only at the very end, so trailing
// newlines, CRLF and extra lines are rejected.
const TEMPLATE = new RegExp(
  '^([A-Za-z0-9.-]+(?::\\d{1,5})?) wants you to sign in with your Solana account:\\n' +
    '([1-9A-HJ-NP-Za-km-z]{32,44})\\n' +
    '\\n' +
    escapeRe(STATEMENT) +
    '\\n' +
    '\\n' +
    'Nonce: ([0-9a-f]{32})\\n' +
    'Issued At: (\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z)$',
);

/** Strict parse against the template; null for anything that does not match exactly. */
export function parseSignInMessage(message: string): SignInFields | null {
  if (typeof message !== 'string' || message.length > 1024) return null;
  const m = TEMPLATE.exec(message);
  if (!m) return null;
  const [, domain, address, nonce, issuedAt] = m;
  // Reject calendar-invalid dates (e.g. month 13) and silent rollovers (Feb 30 -> Mar 2).
  const t = Date.parse(issuedAt);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 19) !== issuedAt.slice(0, 19)) return null;
  return { domain, address, nonce, issuedAt };
}
