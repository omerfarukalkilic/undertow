import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryKV } from '@/lib/store/kv';

const h = vi.hoisted(() => ({
  kv: { current: undefined as unknown },
  wallet: { current: null as string | null },
  searchTokens: vi.fn(),
  quickCheck: vi.fn(),
}));
vi.mock('@/lib/env', () => ({ getEnv: () => ({ APP_DOMAIN: undefined }), configProblems: () => [] }));
vi.mock('@/lib/store/kv', async (orig) => ({ ...(await orig<typeof import('@/lib/store/kv')>()), getKV: () => h.kv.current }));
vi.mock('@/lib/auth/session', () => ({ getSessionWallet: async () => h.wallet.current }));
vi.mock('@/lib/search', () => ({ searchTokens: h.searchTokens }));
vi.mock('@/lib/wallet-scan', () => ({ quickCheck: h.quickCheck }));

import { GET } from './search/route';
import { POST } from './scan/route';

const HOST = 'localhost:3000';
const ADDR = 'So11111111111111111111111111111111111111112';
const get = (q: string) => new Request(`http://${HOST}/api/search?q=${encodeURIComponent(q)}`, { headers: { host: HOST, 'x-real-ip': '9.9.9.9' } });
const post = (body?: unknown) =>
  new Request(`http://${HOST}/api/scan`, {
    method: 'POST',
    headers: { host: HOST, 'content-type': 'application/json', 'x-real-ip': '9.9.9.9' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  h.kv.current = new MemoryKV();
  h.wallet.current = null;
  h.searchTokens.mockReset().mockResolvedValue([]);
  h.quickCheck.mockReset().mockResolvedValue({ items: [], truncated: false });
});

describe('GET /api/search', () => {
  it('rejects queries outside 2-40 chars after trim', async () => {
    expect((await GET(get(' a '))).status).toBe(400);
    expect((await GET(get('x'.repeat(41)))).status).toBe(400);
    expect((await GET(get(''))).status).toBe(400);
    expect(h.searchTokens).not.toHaveBeenCalled();
  });
  it('searches with the trimmed query', async () => {
    const res = await GET(get('  bonk '));
    expect(res.status).toBe(200);
    expect(h.searchTokens).toHaveBeenCalledWith('bonk');
  });
  it('rate limits at 30 per window', async () => {
    for (let i = 0; i < 30; i++) expect((await GET(get('bonk'))).status).toBe(200);
    expect((await GET(get('bonk'))).status).toBe(429);
  });
});

describe('POST /api/scan', () => {
  it('400 when no session and no/invalid address', async () => {
    expect((await POST(post())).status).toBe(400);
    expect((await POST(post({ address: 'not-an-address' }))).status).toBe(400);
    expect(h.quickCheck).not.toHaveBeenCalled();
  });
  it('uses body address when logged out', async () => {
    const res = await POST(post({ address: ADDR }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ wallet: ADDR, items: [], truncated: false, quick: true });
    expect(h.quickCheck).toHaveBeenCalledWith(ADDR);
  });
  it('session wallet wins over body', async () => {
    h.wallet.current = ADDR;
    await POST(post({ address: 'ignored' }));
    expect(h.quickCheck).toHaveBeenCalledWith(ADDR);
  });
  it('rate limits at 5 per window', async () => {
    for (let i = 0; i < 5; i++) expect((await POST(post({ address: ADDR }))).status).toBe(200);
    expect((await POST(post({ address: ADDR }))).status).toBe(429);
  });
  it('maps upstream failure to 502 without leaking details', async () => {
    h.quickCheck.mockRejectedValue(new Error('secret rpc url'));
    const res = await POST(post({ address: ADDR }));
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain('secret');
  });
});
