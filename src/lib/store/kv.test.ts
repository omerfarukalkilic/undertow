import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryKV } from './kv';

describe('MemoryKV', () => {
  it('set nx returns false when key exists', async () => {
    const kv = new MemoryKV();
    expect(await kv.set('a', 1, { nx: true })).toBe(true);
    expect(await kv.set('a', 2, { nx: true })).toBe(false);
    expect(await kv.get<number>('a')).toBe(1);
  });

  it('honors ttl via the injected clock', async () => {
    let t = 1000;
    const kv = new MemoryKV(() => t);
    await kv.set('a', 'x', { ttlSec: 10 });
    t += 9_999;
    expect(await kv.get('a')).toBe('x');
    t += 2;
    expect(await kv.get('a')).toBeNull();
    expect(await kv.set('a', 'y', { nx: true })).toBe(true);
  });

  it('incrBy sets ttl only on creation', async () => {
    let t = 0;
    const kv = new MemoryKV(() => t);
    expect(await kv.incrBy('c', 1, 10)).toBe(1);
    t += 6_000;
    expect(await kv.incrBy('c', 1, 10)).toBe(2);
    t += 5_000;
    expect(await kv.get('c')).toBeNull();
  });

  it('del removes a key', async () => {
    const kv = new MemoryKV();
    await kv.set('a', 1);
    await kv.del('a');
    expect(await kv.get('a')).toBeNull();
  });

  it('take returns the value once and deletes it', async () => {
    const kv = new MemoryKV();
    await kv.set('n', 1, { ttlSec: 60 });
    expect(await kv.take<number>('n')).toBe(1);
    expect(await kv.take('n')).toBeNull();
    expect(await kv.get('n')).toBeNull();
  });

  it('take respects ttl', async () => {
    let t = 0;
    const kv = new MemoryKV(() => t);
    await kv.set('n', 'x', { ttlSec: 5 });
    t += 5_000;
    expect(await kv.take('n')).toBeNull();
  });

  it('concurrent takes: exactly one wins', async () => {
    const kv = new MemoryKV();
    await kv.set('n', 1);
    const rs = await Promise.all([kv.take('n'), kv.take('n'), kv.take('n')]);
    expect(rs.filter((r) => r !== null)).toHaveLength(1);
  });
});

describe('MemoryKV expire', () => {
  it('resets the ttl of an existing key and creates nothing', async () => {
    let t = 0;
    const kv = new MemoryKV(() => t);
    await kv.set('a', 1, { ttlSec: 10 });
    t = 9_000;
    await kv.expire('a', 10);
    await kv.expire('b', 10);
    t = 18_000;
    expect(await kv.get('a')).toBe(1);
    expect(await kv.get('b')).toBeNull();
    t = 19_001;
    expect(await kv.get('a')).toBeNull();
  });
});

describe('MemoryKV sets', () => {
  it('sadd / srem / smembers, duplicates ignored, an empty set disappears', async () => {
    const kv = new MemoryKV();
    expect(await kv.smembers('s')).toEqual([]);
    await kv.sadd('s', 'a');
    await kv.sadd('s', 'b');
    await kv.sadd('s', 'a');
    expect((await kv.smembers('s')).sort()).toEqual(['a', 'b']);
    await kv.srem('s', 'a');
    await kv.srem('s', 'missing');
    expect(await kv.smembers('s')).toEqual(['b']);
    await kv.srem('s', 'b');
    expect(await kv.get('s')).toBeNull();
  });

  it('concurrent adds are all kept (no read-modify-write)', async () => {
    const kv = new MemoryKV();
    await Promise.all(Array.from({ length: 20 }, (_, i) => kv.sadd('s', `w${i}`)));
    expect(await kv.smembers('s')).toHaveLength(20);
  });

  it('a set op on a plain value fails like Redis WRONGTYPE', async () => {
    const kv = new MemoryKV();
    await kv.set('x', ['a']);
    await expect(kv.sadd('x', 'b')).rejects.toThrow('WRONGTYPE');
  });
});

describe('getKV', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  const load = async (env: Record<string, string>) => {
    vi.resetModules();
    for (const [k, v] of Object.entries({ COINGECKO_API_KEY: 'k', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '', ...env })) vi.stubEnv(k, v);
    return import('./kv');
  };

  it('dev and tests without Upstash use the in-memory store', async () => {
    const mod = await load({ NODE_ENV: 'development' });
    expect(mod.getKV()).toBeInstanceOf(mod.MemoryKV);
  });

  it('production without both Upstash variables throws a ConfigError naming them (no fallback)', async () => {
    const cases: Record<string, string>[] = [{}, { UPSTASH_REDIS_REST_URL: 'https://u.example' }, { UPSTASH_REDIS_REST_TOKEN: 'tok-value' }];
    for (const env of cases) {
      const mod = await load({ NODE_ENV: 'production', ...env });
      const { ConfigError } = await import('@/lib/env');
      let err: unknown;
      try {
        mod.getKV();
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(ConfigError);
      expect(String(err)).toContain('UPSTASH_REDIS_REST');
      expect(String(err)).not.toContain('tok-value');
      expect(String(err)).not.toContain('u.example');
    }
  });

  it('production with both Upstash variables uses Upstash', async () => {
    const mod = await load({ NODE_ENV: 'production', UPSTASH_REDIS_REST_URL: 'https://u.example', UPSTASH_REDIS_REST_TOKEN: 't' });
    expect(mod.getKV()).toBeInstanceOf(mod.UpstashKV);
  });
});
