import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyze, readCached, scan, search } from './api-client';

const respond = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(body, { status })));
afterEach(() => vi.unstubAllGlobals());

describe('api-client failure mapping', () => {
  it('503 misconfigured maps to its own kind on every call', async () => {
    respond(503, { error: 'misconfigured' });
    expect(await analyze('M')).toEqual({ kind: 'misconfigured', status: 503 });
    expect(await readCached('M')).toEqual({ kind: 'misconfigured', status: 503 });
    expect(await search('bonk')).toEqual({ kind: 'misconfigured', status: 503 });
    expect(await scan(null)).toEqual({ kind: 'misconfigured', status: 503 });
  });

  it('other 5xx stay generic server failures', async () => {
    respond(500, { error: 'internal error' });
    expect(await analyze('M')).toEqual({ kind: 'server', status: 500 });
    respond(503, { error: 'something else' });
    expect(await analyze('M')).toEqual({ kind: 'server', status: 503 });
  });
});
