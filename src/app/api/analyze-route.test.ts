import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryKV } from '@/lib/store/kv';

const h = vi.hoisted(() => ({
  kv: { current: undefined as unknown },
  wallet: { current: null as string | null },
  analyzeToken: vi.fn(),
}));
vi.mock('@/lib/env', () => ({ getEnv: () => ({ APP_DOMAIN: undefined }) }));
vi.mock('@/lib/store/kv', async (orig) => ({ ...(await orig<typeof import('@/lib/store/kv')>()), getKV: () => h.kv.current }));
vi.mock('@/lib/auth/session', () => ({ getSessionWallet: async () => h.wallet.current }));
vi.mock('@/lib/analyze', () => ({ analyzeToken: h.analyzeToken }));

import { maxDuration, POST } from './analyze/route';

const HOST = 'localhost:3000';
const WALLET = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';
const MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const post = (body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://${HOST}/api/analyze`, {
    method: 'POST',
    headers: { host: HOST, 'content-type': 'application/json', 'x-real-ip': '7.7.7.7', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  h.kv.current = new MemoryKV();
  h.wallet.current = WALLET;
  h.analyzeToken.mockReset().mockResolvedValue({ status: 200, result: { mint: MINT, cached: false } });
});

describe('POST /api/analyze', () => {
  it('sets maxDuration 300', () => {
    expect(maxDuration).toBe(300);
  });
  it('401 without session', async () => {
    h.wallet.current = null;
    const res = await POST(post({ mint: MINT }));
    expect(res.status).toBe(401);
    expect(h.analyzeToken).not.toHaveBeenCalled();
  });
  it('400 on a bad mint, without echoing the input', async () => {
    for (const body of [{ mint: 'not<script>' }, {}, { mint: 42 }, undefined]) {
      const res = await POST(post(body));
      expect(res.status).toBe(400);
      expect(JSON.stringify(await res.json())).not.toContain('script');
    }
    expect(h.analyzeToken).not.toHaveBeenCalled();
  });
  it('403 on a foreign Origin', async () => {
    const res = await POST(post({ mint: MINT }, { origin: 'https://evil.example' }));
    expect(res.status).toBe(403);
  });
  it('429 after 10 requests per window, before session/body work', async () => {
    for (let i = 0; i < 10; i++) expect((await POST(post({ mint: MINT }))).status).toBe(200);
    h.wallet.current = null;
    expect((await POST(post({ mint: 'bad' }))).status).toBe(429);
  });
  it('passes mint, wallet, plan to analyzeToken and returns its status/result', async () => {
    const res = await POST(post({ mint: MINT }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ mint: MINT, cached: false });
    expect(h.analyzeToken).toHaveBeenCalledWith(MINT, expect.objectContaining({ wallet: WALLET, plan: 'free', kv: h.kv.current }));
  });
  it('maps an analyze error to its status and { error }', async () => {
    h.analyzeToken.mockResolvedValue({ status: 429, error: 'quota_exceeded' });
    const res = await POST(post({ mint: MINT }));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'quota_exceeded' });
  });
  it('409 in_progress passes through', async () => {
    h.analyzeToken.mockResolvedValue({ status: 409, error: 'in_progress' });
    const res = await POST(post({ mint: MINT }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'in_progress' });
  });
  it('unexpected throw → 500 without details', async () => {
    h.analyzeToken.mockRejectedValue(new Error('secret detail'));
    const res = await POST(post({ mint: MINT }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('secret');
  });
});
