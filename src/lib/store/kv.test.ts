import { describe, expect, it } from 'vitest';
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
