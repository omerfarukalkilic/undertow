import type { KV } from './kv';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const DEFAULT_BACKOFF_MS = [50, 100, 200, 400];

/**
 * Short mutex on `key` (SET NX with a TTL, so a crashed holder cannot block for longer than `ttlSec`). Retries with
 * `backoffMs` between attempts. Returns a release function, or null when the lock could not be taken.
 */
export async function acquireLock(kv: KV, key: string, ttlSec: number, backoffMs: readonly number[] = DEFAULT_BACKOFF_MS): Promise<(() => Promise<void>) | null> {
  const token = crypto.randomUUID();
  for (let attempt = 0; ; attempt++) {
    if (await kv.set(key, token, { nx: true, ttlSec })) {
      return async () => {
        // only release our own lock (it may have expired and been taken by another request)
        if ((await kv.get(key)) === token) await kv.del(key);
      };
    }
    if (attempt >= backoffMs.length) return null;
    await sleep(backoffMs[attempt]);
  }
}
