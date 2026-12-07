import 'server-only';
import { Redis } from '@upstash/redis';
import { ConfigError, getEnv } from '@/lib/env';

export interface KV {
  get<T>(k: string): Promise<T | null>;
  /** With `nx`, returns false (and writes nothing) when the key already exists. */
  set(k: string, v: unknown, opts?: { ttlSec?: number; nx?: boolean }): Promise<boolean>;
  /** Atomic add; `ttlSec` is applied only when the key is created by this call. */
  incrBy(k: string, n: number, ttlSec?: number): Promise<number>;
  del(k: string): Promise<void>;
  /** Atomic read-and-delete (single use). Returns null when absent or expired. */
  take<T>(k: string): Promise<T | null>;
  /** Atomic set add / remove of one string member (Redis SADD / SREM): no read-modify-write, no lost update. */
  sadd(k: string, member: string): Promise<void>;
  srem(k: string, member: string): Promise<void>;
  /** All members, in no particular order; [] when the set does not exist. */
  smembers(k: string): Promise<string[]>;
  /** Reset the TTL of an existing key (Redis EXPIRE); nothing when the key does not exist. */
  expire(k: string, ttlSec: number): Promise<void>;
}

type Entry = { v: unknown; exp?: number };

/** In-process store for tests and local dev. TTL is checked on read against `now`. */
export class MemoryKV implements KV {
  private m = new Map<string, Entry>();
  constructor(private now: () => number = () => Date.now()) {}

  private live(k: string): Entry | undefined {
    const e = this.m.get(k);
    if (e && e.exp !== undefined && e.exp <= this.now()) {
      this.m.delete(k);
      return undefined;
    }
    return e;
  }

  async get<T>(k: string): Promise<T | null> {
    const e = this.live(k);
    return e ? (e.v as T) : null;
  }

  async set(k: string, v: unknown, opts?: { ttlSec?: number; nx?: boolean }): Promise<boolean> {
    if (opts?.nx && this.live(k)) return false;
    this.m.set(k, { v, exp: opts?.ttlSec ? this.now() + opts.ttlSec * 1000 : undefined });
    return true;
  }

  // No await between read and write, so this is atomic within one JS process.
  async incrBy(k: string, n: number, ttlSec?: number): Promise<number> {
    const e = this.live(k);
    if (!e) {
      this.m.set(k, { v: n, exp: ttlSec ? this.now() + ttlSec * 1000 : undefined });
      return n;
    }
    e.v = Number(e.v) + n;
    return e.v as number;
  }

  async expire(k: string, ttlSec: number): Promise<void> {
    const e = this.live(k);
    if (e) e.exp = this.now() + ttlSec * 1000;
  }

  async del(k: string): Promise<void> {
    this.m.delete(k);
  }

  // No await between read and delete: atomic within one JS process.
  async take<T>(k: string): Promise<T | null> {
    const e = this.live(k);
    if (!e) return null;
    this.m.delete(k);
    return e.v as T;
  }

  private setOf(k: string): Set<string> | undefined {
    const v = this.live(k)?.v;
    if (v === undefined) return undefined;
    if (!(v instanceof Set)) throw new Error('WRONGTYPE: not a set'); // as Redis does
    return v as Set<string>;
  }

  // Set operations: synchronous between read and write, so atomic within one JS process.
  async sadd(k: string, member: string): Promise<void> {
    const cur = this.setOf(k);
    if (cur) cur.add(member);
    else this.m.set(k, { v: new Set([member]) });
  }

  async srem(k: string, member: string): Promise<void> {
    const cur = this.setOf(k);
    if (!cur) return;
    cur.delete(member);
    if (!cur.size) this.m.delete(k); // Redis drops an empty set
  }

  async smembers(k: string): Promise<string[]> {
    return [...(this.setOf(k) ?? [])];
  }
}

/** Upstash REST client; values are JSON-(de)serialized by @upstash/redis. */
export class UpstashKV implements KV {
  private r: Redis;
  constructor(url: string, token: string) {
    this.r = new Redis({ url, token });
  }

  async get<T>(k: string): Promise<T | null> {
    return (await this.r.get<T>(k)) ?? null;
  }

  async set(k: string, v: unknown, opts?: { ttlSec?: number; nx?: boolean }): Promise<boolean> {
    const o = {
      ...(opts?.ttlSec ? { ex: opts.ttlSec } : {}),
      ...(opts?.nx ? { nx: true as const } : {}),
    };
    const res = await this.r.set(k, v, o as { ex: number; nx: true });
    return res === 'OK';
  }

  // INCRBY then EXPIRE only when the result equals the increment (key was just created),
  // so the TTL is not extended on every call. Not a single atomic step: a crash between
  // the two calls could leave a key without TTL; acceptable for day-scoped counters.
  async incrBy(k: string, n: number, ttlSec?: number): Promise<number> {
    const res = await this.r.incrby(k, n);
    if (ttlSec && res === n) await this.r.expire(k, ttlSec);
    return res;
  }

  async del(k: string): Promise<void> {
    await this.r.del(k);
  }

  async expire(k: string, ttlSec: number): Promise<void> {
    await this.r.expire(k, ttlSec);
  }

  // GETDEL is a single atomic Redis command, so concurrent takes cannot both win.
  async take<T>(k: string): Promise<T | null> {
    return (await this.r.getdel<T>(k)) ?? null;
  }

  async sadd(k: string, member: string): Promise<void> {
    await this.r.sadd(k, member);
  }

  async srem(k: string, member: string): Promise<void> {
    await this.r.srem(k, member);
  }

  async smembers(k: string): Promise<string[]> {
    // members are base58 addresses: never JSON, so @upstash/redis returns them as the strings they are
    return (await this.r.smembers<string[]>(k)).map(String);
  }
}

let singleton: KV | undefined;

/**
 * Upstash when both variables are set. In production a missing variable throws (fail closed): an in-memory
 * store per instance would make the daily budget, quotas, rate limits, locks and sign-in nonces per-instance.
 * Dev and tests fall back to MemoryKV.
 */
export function getKV(): KV {
  if (singleton) return singleton;
  const env = getEnv();
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    singleton = new UpstashKV(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN);
  } else if (process.env.NODE_ENV === 'production') {
    throw new ConfigError(['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN'].filter((k) => !env[k as keyof typeof env]));
  } else {
    singleton = new MemoryKV();
  }
  return singleton;
}
