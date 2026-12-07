import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { fetchJson, UpstreamError } from './http';

const schema = z.object({ ok: z.boolean() });
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('fetchJson', () => {
  it('retries 429 then succeeds', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json({}, 429, { 'retry-after': '0' }))
      .mockResolvedValueOnce(json({ ok: true }));
    vi.stubGlobal('fetch', f);
    await expect(fetchJson('https://x.test/a', { schema })).resolves.toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("maps 401/403 with plan message to kind 'plan'", async () => {
    const body = { status: { error_code: 10005, error_message: 'Endpoint not available on your plan.' } };
    for (const status of [401, 403]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(body, status)));
      const err = await fetchJson('https://x.test/a', { schema }).catch((e) => e);
      expect(err).toBeInstanceOf(UpstreamError);
      expect(err.kind).toBe('plan');
      expect(err.status).toBe(status);
    }
  });

  it("maps 401 without plan message to 'upstream'", async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ status: { error_code: 10002, error_message: 'Missing API key' } }, 401)));
    const err = await fetchJson('https://x.test/a', { schema }).catch((e) => e);
    expect(err.kind).toBe('upstream');
  });

  it("exhausted 429 with 'subscribe to our API plans' body is rate_limited, not plan", async () => {
    const body = { status: { error_code: 429, error_message: "You've exceeded the Rate Limit. Please visit https://www.coingecko.com/en/api/pricing to subscribe to our API plans for higher rate limits." } };
    const f = vi.fn().mockImplementation(async () => json(body, 429, { 'retry-after': '0' }));
    vi.stubGlobal('fetch', f);
    const err = await fetchJson('https://x.test/a', { schema, retries: 1 }).catch((e) => e);
    expect(err.kind).toBe('rate_limited');
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("maps 10005 body to plan on a 400 too", async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ status: { error_code: 10005, error_message: 'x' } }, 400)));
    const err = await fetchJson('https://x.test/a', { schema }).catch((e) => e);
    expect(err.kind).toBe('plan');
  });

  it("maps 404 to 'not_found'", async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({}, 404)));
    const err = await fetchJson('https://x.test/a', { schema }).catch((e) => e);
    expect(err.kind).toBe('not_found');
  });

  it('does not retry 400', async () => {
    const f = vi.fn().mockResolvedValue(json({}, 400));
    vi.stubGlobal('fetch', f);
    const err = await fetchJson('https://x.test/a', { schema }).catch((e) => e);
    expect(err).toBeInstanceOf(UpstreamError);
    expect(err.kind).toBe('upstream');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('gives up with rate_limited after retries exhausted', async () => {
    const f = vi.fn().mockImplementation(async () => json({}, 429, { 'retry-after': '0' }));
    vi.stubGlobal('fetch', f);
    const err = await fetchJson('https://x.test/a', { schema, retries: 2 }).catch((e) => e);
    expect(err.kind).toBe('rate_limited');
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("aborts after timeoutMs with kind 'timeout'", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(
        (_u: string, init: RequestInit) =>
          new Promise((_res, rej) => {
            init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
          }),
      ),
    );
    const err = await fetchJson('https://x.test/a', { schema, timeoutMs: 20, retries: 0 }).catch((e) => e);
    expect(err).toBeInstanceOf(UpstreamError);
    expect(err.kind).toBe('timeout');
  });

  it('rejects a body that fails the schema', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ ok: 'nope' })));
    const err = await fetchJson('https://x.test/a', { schema }).catch((e) => e);
    expect(err).toBeInstanceOf(UpstreamError);
    expect(err.kind).toBe('upstream');
  });
});
