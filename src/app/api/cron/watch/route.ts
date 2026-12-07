import { connection } from 'next/server';
import { json } from '@/lib/auth/request';
import { getEnv } from '@/lib/env';
import { getKV } from '@/lib/store/kv';
import { cronAuthorized } from '@/lib/watch/api';
import { runDailyCheck } from '@/lib/watch/cron';

export const maxDuration = 300;

/** Daily watchlist check, called by Vercel Cron with `Authorization: Bearer $CRON_SECRET`. */
export async function GET(req: Request) {
  await connection(); // never prerendered at build: every call is a real run
  const secret = getEnv().CRON_SECRET;
  if (!secret) {
    console.error('[cron/watch] CRON_SECRET is not set');
    return json({ error: 'misconfigured' }, 503);
  }
  if (!cronAuthorized(req.headers.get('authorization'), secret)) return json({ error: 'unauthorized' }, 401);
  const t0 = Date.now();
  try {
    const summary = await runDailyCheck(getKV());
    console.log(JSON.stringify({ evt: 'watch_cron', ...summary, ms: Date.now() - t0 }));
    return json(summary);
  } catch (err) {
    console.error('[cron/watch]', err instanceof Error ? err.message : '');
    return json({ error: 'internal error' }, 500);
  }
}
