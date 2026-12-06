import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSigner, getBase58Decoder, signBytes } from '@solana/kit';
import { MemoryKV } from '@/lib/store/kv';
import { buildSignInMessage } from '@/lib/auth/siws';
import { verifySessionToken } from '@/lib/auth/session';

const SECRET = 's'.repeat(32);

const h = vi.hoisted(() => {
  type Opts = Record<string, unknown>;
  const jar = new Map<string, { value: string; opts: Opts }>();
  const store = {
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)!.value } : undefined),
    set: (name: string, value: string, opts: Opts = {}) => {
      jar.set(name, { value, opts });
    },
    delete: (name: string) => {
      jar.delete(name);
    },
  };
  return { jar, store, kv: { current: undefined as unknown }, env: { APP_DOMAIN: undefined as string | undefined } };
});

vi.mock('next/headers', () => ({ cookies: async () => h.store }));
vi.mock('@/lib/env', () => ({
  getEnv: () => ({ APP_DOMAIN: h.env.APP_DOMAIN, SESSION_SECRET: 's'.repeat(32) }),
  // the production gate itself is covered in config-gate.test.ts; here expectedDomain's own fail-closed path is tested
  configProblems: () => [],
}));
vi.mock('@/lib/store/kv', async (orig) => {
  const mod = await orig<typeof import('@/lib/store/kv')>();
  return { ...mod, getKV: () => h.kv.current };
});

import { POST as noncePOST } from './nonce/route';
import { POST as verifyPOST } from './verify/route';
import { POST as logoutPOST } from './logout/route';

const HOST = 'localhost:3000';

function req(path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://${HOST}${path}`, {
    method: 'POST',
    headers: { host: HOST, 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function signIn(headers: Record<string, string> = {}) {
  const signer = await generateKeyPairSigner();
  const { nonce } = await (await noncePOST(req('/api/auth/nonce'))).json();
  const message = buildSignInMessage({ domain: HOST, address: signer.address, nonce, issuedAt: new Date().toISOString() });
  const sig = await signBytes(signer.keyPair.privateKey, new TextEncoder().encode(message));
  const body = { message, signature: getBase58Decoder().decode(sig), address: signer.address };
  return { signer, res: await verifyPOST(req('/api/auth/verify', body, headers)) };
}

beforeEach(() => {
  h.jar.clear();
  h.kv.current = new MemoryKV();
  h.env.APP_DOMAIN = undefined;
});

describe('auth routes', () => {
  it('nonce returns 32 hex chars', async () => {
    const res = await noncePOST(req('/api/auth/nonce'));
    expect(res.status).toBe(200);
    const { nonce } = await res.json();
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('verify happy path sets the session cookie', async () => {
    const { signer, res } = await signIn({ origin: `http://${HOST}` });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ wallet: signer.address });
    const c = h.jar.get('tra_session');
    expect(c).toBeDefined();
    expect(c!.opts).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/', maxAge: 7 * 86_400, secure: false });
    expect(await verifySessionToken(c!.value, SECRET)).toBe(signer.address);
  });

  it('bad Origin is rejected with 403', async () => {
    const r1 = await noncePOST(req('/api/auth/nonce', undefined, { origin: 'https://evil.example' }));
    expect(r1.status).toBe(403);
    const { res } = await signIn({ origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(h.jar.has('tra_session')).toBe(false);
    const r3 = await logoutPOST(req('/api/auth/logout', undefined, { origin: 'null' }));
    expect(r3.status).toBe(403);
  });

  it('APP_DOMAIN overrides Host for the expected domain', async () => {
    h.env.APP_DOMAIN = 'app.example.com';
    const { res } = await signIn();
    expect(res.status).toBe(401);
    expect(h.jar.has('tra_session')).toBe(false);
  });

  it('production without APP_DOMAIN fails closed with 503 misconfigured and logs the variable name once', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { res } = await signIn();
      expect(res.status).toBe(503);
      expect(await res.text()).not.toContain(HOST);
      expect(h.jar.has('tra_session')).toBe(false);
      await verifyPOST(req('/api/auth/verify', {}));
      expect(err).toHaveBeenCalledTimes(1);
      expect(String(err.mock.calls[0])).toContain('APP_DOMAIN');
      expect(String(err.mock.calls[0])).not.toContain(HOST);

      h.env.APP_DOMAIN = HOST;
      const ok = await signIn({ origin: `https://${HOST}` });
      expect(ok.res.status).toBe(200);
    } finally {
      vi.unstubAllEnvs();
      err.mockRestore();
    }
  });

  it('invalid body gives 400 without echoing input', async () => {
    const marker = 'ECHO_MARKER_123';
    for (const body of ['{not json', { message: marker }, { message: marker, signature: 'x', address: 'y', extra: 1 }]) {
      const res = await verifyPOST(req('/api/auth/verify', body));
      expect(res.status).toBe(400);
      expect(await res.text()).not.toContain(marker);
    }
  });

  it('bad signature gives 401 and no cookie', async () => {
    const signer = await generateKeyPairSigner();
    const { nonce } = await (await noncePOST(req('/api/auth/nonce'))).json();
    const message = buildSignInMessage({ domain: HOST, address: signer.address, nonce, issuedAt: new Date().toISOString() });
    const res = await verifyPOST(
      req('/api/auth/verify', { message, signature: getBase58Decoder().decode(new Uint8Array(64)), address: signer.address }),
    );
    expect(res.status).toBe(401);
    expect(h.jar.has('tra_session')).toBe(false);
  });

  it('nonce route is rate limited per IP', async () => {
    let last = 200;
    for (let i = 0; i < 40; i++) last = (await noncePOST(req('/api/auth/nonce'))).status;
    expect(last).toBe(429);
    expect((await noncePOST(req('/api/auth/nonce', undefined, { 'x-forwarded-for': '5.6.7.8' }))).status).toBe(200);
  });

  it('spoofed left-most x-forwarded-for entry does not bypass the rate limit', async () => {
    let last = 200;
    for (let i = 0; i < 40; i++) {
      last = (await noncePOST(req('/api/auth/nonce', undefined, { 'x-forwarded-for': `10.0.0.${i}, 9.9.9.9` }))).status;
    }
    expect(last).toBe(429);
  });

  it('client IP prefers x-vercel-forwarded-for, then x-real-ip, over x-forwarded-for', async () => {
    for (let i = 0; i < 40; i++) {
      await noncePOST(req('/api/auth/nonce', undefined, { 'x-vercel-forwarded-for': '7.7.7.7', 'x-forwarded-for': `1.1.1.${i}` }));
    }
    const vercel = await noncePOST(req('/api/auth/nonce', undefined, { 'x-vercel-forwarded-for': '7.7.7.7, 2.2.2.2' }));
    expect(vercel.status).toBe(429);
    for (let i = 0; i < 40; i++) {
      await noncePOST(req('/api/auth/nonce', undefined, { 'x-real-ip': ' 8.8.8.8 ', 'x-forwarded-for': `1.1.2.${i}` }));
    }
    expect((await noncePOST(req('/api/auth/nonce', undefined, { 'x-real-ip': '8.8.8.8' }))).status).toBe(429);
  });

  it('logout clears the cookie', async () => {
    await signIn();
    expect(h.jar.has('tra_session')).toBe(true);
    const res = await logoutPOST(req('/api/auth/logout'));
    expect(res.status).toBe(200);
    const c = h.jar.get('tra_session');
    expect(c?.value ?? '').toBe('');
    expect(c?.opts.maxAge).toBe(0);
  });
});
