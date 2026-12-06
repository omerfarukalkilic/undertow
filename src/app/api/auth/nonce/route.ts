import { guard, json } from '@/lib/auth/request';
import { createNonce } from '@/lib/auth/siws';
import { getKV } from '@/lib/store/kv';

export async function POST(req: Request) {
  const g = await guard(req, 'auth-nonce', 30);
  if ('error' in g) return g.error;
  return json({ nonce: await createNonce(getKV()) });
}
